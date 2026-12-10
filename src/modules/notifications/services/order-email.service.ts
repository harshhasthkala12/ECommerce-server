import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'node:crypto';
import { Model, Types } from 'mongoose';
import {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
} from '../../orders/enums/order-status.enum';
import { Order, OrderDocument } from '../../orders/schemas/order.schema';
import { EmailOutboxStatus, EmailOutboxType } from '../enums/email-outbox.enum';
import type {
  EmailSweepResult,
  MailConfig,
} from '../interfaces/mail.interface';
import { EmailOutboxRepository } from '../repositories/email-outbox.repository';
import type { EmailOutbox } from '../schemas/email-outbox.schema';
import {
  ADMIN_EMAIL_SUBJECT,
  CUSTOMER_EMAIL_SUBJECT,
  createAdminOrderEmailText,
  createCustomerOrderEmailHtml,
  normalizeOrderCustomer,
} from '../templates/order-email.template';
import {
  MailDeliveryException,
  SmtpMailerService,
} from './smtp-mailer.service';

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_LEASE_MS = 120_000;
const BASE_RETRY_DELAY_MS = 60_000;
const MAX_RETRY_DELAY_MS = 3_600_000;

export function computeEmailRetryDelayMs(attempt: number): number {
  const exponent = Math.max(0, attempt - 1);
  return Math.min(BASE_RETRY_DELAY_MS * 2 ** exponent, MAX_RETRY_DELAY_MS);
}

@Injectable()
export class OrderEmailService {
  private readonly logger = new Logger(OrderEmailService.name);

  constructor(
    private readonly outbox: EmailOutboxRepository,
    private readonly mailer: SmtpMailerService,
    private readonly config: ConfigService,
    @InjectModel(Order.name)
    private readonly orders: Model<OrderDocument>,
  ) {}

  async enqueueOrderConfirmation(
    orderId: Types.ObjectId,
    orderNumber: string,
    paymentMethod: string,
    now = new Date(),
  ): Promise<EmailOutbox> {
    return this.outbox.ensureOrderConfirmation(
      orderId,
      orderNumber,
      paymentMethod,
      this.maxAttempts(),
      now,
    );
  }

  async enqueueAndDispatchOrderConfirmation(
    order: Pick<Order, '_id' | 'orderNumber' | 'payment'>,
    now = new Date(),
  ): Promise<void> {
    try {
      const entry = await this.enqueueOrderConfirmation(
        order._id,
        order.orderNumber,
        order.payment.method,
        now,
      );
      await this.dispatchOutboxEntry(entry._id, now);
    } catch (error: unknown) {
      // Never allow email errors to break checkout or payment confirmation.
      this.logger.warn({
        operation: 'email.outbox.enqueue_failed',
        orderNumber: order.orderNumber,
        errorCode: this.extractErrorCode(error),
      });
    }
  }

  async enqueueAndDispatchByOrderId(
    orderId: Types.ObjectId,
    now = new Date(),
  ): Promise<void> {
    let order: Order | null = null;
    try {
      order = await this.orders.findOne({ _id: orderId }).lean<Order>().exec();
      if (!order || !this.isEligibleForConfirmation(order)) return;
      const entry = await this.enqueueOrderConfirmation(
        order._id,
        order.orderNumber,
        order.payment.method,
        now,
      );
      await this.dispatchOutboxEntry(entry._id, now);
    } catch (error: unknown) {
      // Never fail order confirmation / payment recovery on mail transport issues.
      this.logger.warn({
        operation: 'email.outbox.confirm_dispatch_failed',
        orderNumber: order?.orderNumber,
        errorCode: this.extractErrorCode(error),
      });
    }
  }

  async dispatchOutboxEntry(
    outboxId: Types.ObjectId,
    now = new Date(),
  ): Promise<'sent' | 'retry' | 'dead_letter' | 'skipped'> {
    const owner = randomUUID();
    const leaseUntil = new Date(now.getTime() + this.leaseMs());
    const claimed = await this.outbox.claimProcessing(
      outboxId,
      owner,
      now,
      leaseUntil,
    );
    if (!claimed) return 'skipped';

    const order = await this.orders
      .findOne({ _id: claimed.orderId })
      .lean<Order>()
      .exec();

    if (!order || !this.isEligibleForConfirmation(order)) {
      return this.scheduleRetry(
        claimed,
        owner,
        order ? 'ORDER_NOT_ELIGIBLE' : 'ORDER_NOT_FOUND',
        now,
      );
    }

    const customer = normalizeOrderCustomer(order);
    const mailConfig = this.config.get<MailConfig>('mail');
    const siteUrl = mailConfig?.siteUrl || 'http://localhost:3000';
    const adminAccount = mailConfig?.adminAccount?.trim();

    let customerDone = !customer.email || Boolean(claimed.customerSentAt);
    let adminDone = Boolean(claimed.adminSentAt);
    let failureCode: string | undefined;

    if (!customerDone && customer.email) {
      try {
        await this.mailer.sendMail({
          to: customer.email,
          subject: CUSTOMER_EMAIL_SUBJECT,
          html: createCustomerOrderEmailHtml(order, customer, siteUrl),
        });
        await this.outbox.markCustomerSent(claimed._id, owner, new Date());
        customerDone = true;
      } catch (error: unknown) {
        failureCode = this.extractErrorCode(error);
      }
    }

    if (!adminDone) {
      if (!adminAccount) {
        failureCode = failureCode ?? 'ADMIN_EMAIL_NOT_CONFIGURED';
      } else {
        try {
          await this.mailer.sendMail({
            to: adminAccount,
            subject: ADMIN_EMAIL_SUBJECT,
            text: createAdminOrderEmailText(order, customer),
          });
          await this.outbox.markAdminSent(claimed._id, owner, new Date());
          adminDone = true;
        } catch (error: unknown) {
          failureCode = failureCode ?? this.extractErrorCode(error);
        }
      }
    }

    if (customerDone && adminDone) {
      await this.outbox.markSent(claimed._id, owner, new Date());
      this.logger.log({
        operation: 'email.outbox.sent',
        orderNumber: claimed.orderNumber,
        outboxId: claimed._id.toString(),
        attempts: claimed.attempts + 1,
      });
      return 'sent';
    }

    return this.scheduleRetry(
      claimed,
      owner,
      failureCode ?? 'SMTP_SEND_FAILED',
      now,
    );
  }

  async processDue(limit = 50, now = new Date()): Promise<EmailSweepResult> {
    const due = await this.outbox.findDue(now, limit);
    let sent = 0;
    let failed = 0;
    let skipped = 0;

    for (const item of due) {
      try {
        const outcome = await this.dispatchOutboxEntry(item._id, now);
        if (outcome === 'sent') sent++;
        else if (outcome === 'skipped') skipped++;
        else failed++;
      } catch (error: unknown) {
        failed++;
        this.logger.warn({
          operation: 'email.outbox.sweep_item_failed',
          orderNumber: item.orderNumber,
          errorCode: this.extractErrorCode(error),
        });
      }
    }

    return { examined: due.length, sent, failed, skipped };
  }

  findOutboxRecord(orderId: Types.ObjectId): Promise<EmailOutbox | null> {
    return this.outbox.findByOrderIdAndType(
      orderId,
      EmailOutboxType.ORDER_CONFIRMATION,
    );
  }

  private async scheduleRetry(
    claimed: EmailOutbox,
    owner: string,
    errorCode: string,
    now: Date,
  ): Promise<'retry' | 'dead_letter'> {
    const nextAttemptCount = claimed.attempts + 1;
    const exhausted = nextAttemptCount >= claimed.maxAttempts;
    const nextStatus = exhausted
      ? EmailOutboxStatus.DEAD_LETTER
      : EmailOutboxStatus.RETRY;
    const delayMs = exhausted ? 0 : computeEmailRetryDelayMs(nextAttemptCount);
    const nextAttemptAt = new Date(now.getTime() + delayMs);

    await this.outbox.recordFailure(
      claimed._id,
      owner,
      nextAttemptCount,
      nextStatus,
      nextAttemptAt,
      errorCode,
    );

    this.logger.warn({
      operation: exhausted
        ? 'email.outbox.dead_letter'
        : 'email.outbox.retry_scheduled',
      orderNumber: claimed.orderNumber,
      outboxId: claimed._id.toString(),
      attempts: nextAttemptCount,
      errorCode,
    });

    return exhausted ? 'dead_letter' : 'retry';
  }

  private isEligibleForConfirmation(order: Order): boolean {
    if (order.payment.method === PaymentMethod.COD) {
      return (
        order.status !== OrderStatus.FAILED &&
        order.status !== OrderStatus.CANCELLED &&
        order.status !== OrderStatus.REFUNDED
      );
    }

    return (
      order.status === OrderStatus.CONFIRMED &&
      (order.payment.status === PaymentStatus.PAID ||
        order.payment.status === PaymentStatus.PARTIALLY_PAID)
    );
  }

  private maxAttempts(): number {
    return (
      this.config.get<MailConfig>('mail')?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
    );
  }

  private leaseMs(): number {
    return this.config.get<MailConfig>('mail')?.leaseMs ?? DEFAULT_LEASE_MS;
  }

  private extractErrorCode(error: unknown): string {
    if (error instanceof MailDeliveryException) return error.errorCode;
    return 'EMAIL_DELIVERY_FAILED';
  }
}
