import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ERROR_CODES } from '../../common/constants/error-codes.constant';
import { ApplicationException } from '../../common/exceptions/application.exception';
import { OrderStatus, PaymentStatus } from '../orders/enums/order-status.enum';
import type { OrderPaymentEffect } from '../orders/interfaces/order-payment-effect.interface';
import type { Order } from '../orders/schemas/order.schema';
import { OrderService } from '../orders/services/order.service';
import {
  calculateOrderPaymentAmounts,
  hasConsistentSavedPaymentAmounts,
  isOnlinePaymentMethod,
} from '../orders/utils/order-payment.util';
import {
  MERCHANT_ORDER_ID_MAX_LENGTH,
  MERCHANT_ORDER_ID_PATTERN,
  MIN_PAYMENT_AMOUNT_PAISE,
  PAYMENT_POLL_INTERVAL_MS,
  PAYMENT_SWEEP_AGE_MS,
  PAYMENT_SWEEP_LIMIT,
} from './constants/payment.constants';
import { PaymentAttemptState } from './enums/payment-attempt-state.enum';
import type {
  PaymentAttemptResult,
  PaymentAttemptUpdate,
  ReconciliationPath,
} from './interfaces/payment.interface';
import type { PhonePeConfig } from './interfaces/phonepe.interface';
import { PhonePeClientService } from './phonepe-client.service';
import { PaymentRepository } from './repositories/payment.repository';
import type { Payment } from './schemas/payment.schema';

const terminal = (state: PaymentAttemptState): boolean =>
  [
    PaymentAttemptState.COMPLETED,
    PaymentAttemptState.FAILED,
    PaymentAttemptState.EXPIRED,
  ].includes(state);

@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);
  private readonly config: PhonePeConfig;

  constructor(
    config: ConfigService,
    private readonly orders: OrderService,
    private readonly payments: PaymentRepository,
    private readonly client: PhonePeClientService,
  ) {
    this.config = config.getOrThrow<PhonePeConfig>('phonepe');
  }

  /** No client amount, Firebase identity or provider snapshot is accepted here. */
  async initiate(
    orderNumber: string,
    rawToken?: string,
  ): Promise<PaymentAttemptResult> {
    for (let reservation = 0; reservation < 3; reservation++) {
      const order = await this.orders.getAuthorizedForPayment(
        orderNumber,
        rawToken,
      );
      const amount = this.payableAmount(order);
      let latest = await this.payments.findLatestWithToken(order._id);
      if (latest) {
        this.requireSavedIdentity(latest, order, amount);
        if (terminal(latest.state)) {
          await this.recoverOrderEffect(latest);
          if (latest.state === PaymentAttemptState.COMPLETED)
            this.alreadyCompleted();
          // Order effects may have changed payment status; recheck before reservation.
          this.payableAmount(
            await this.orders.getAuthorizedForPayment(orderNumber, rawToken),
          );
        } else {
          if (
            latest.state === PaymentAttemptState.PENDING &&
            latest.expireAt &&
            latest.expireAt > new Date() &&
            latest.tokenUrl
          ) {
            return this.result(latest, order.payment.status, true);
          }
          latest = await this.reconcile(latest.merchantOrderId, 'poll');
          if (!terminal(latest.state)) return this.checkoutResult(latest);
          if (latest.state === PaymentAttemptState.COMPLETED)
            this.alreadyCompleted();
          // Re-read the terminal ordinal and authorization before allocating a retry.
          continue;
        }
      }
      const attempt = (latest?.attempt ?? 0) + 1;
      if (attempt > this.config.maxAttempts)
        throw new ApplicationException(
          'Payment attempt limit reached',
          ERROR_CODES.PAYMENT_ATTEMPT_LIMIT_REACHED,
          HttpStatus.CONFLICT,
        );
      const merchantOrderId = `${order.orderNumber}-${attempt}`;
      if (
        merchantOrderId.length > MERCHANT_ORDER_ID_MAX_LENGTH ||
        !MERCHANT_ORDER_ID_PATTERN.test(merchantOrderId)
      ) {
        throw new ApplicationException(
          'Invalid payment identifier',
          ERROR_CODES.INVALID_MERCHANT_ORDER_ID,
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      let payment: Payment;
      try {
        // Atomic insertion under BOTH ordinal and active-order unique indexes.
        payment = await this.payments.create({
          orderId: order._id,
          orderNumber: order.orderNumber,
          merchantOrderId,
          attempt,
          amount,
          currency: 'INR',
        });
      } catch (error) {
        if (this.isDuplicate(error)) continue;
        throw error;
      }
      return this.checkoutResult(await this.dispatch(payment));
    }
    throw new ApplicationException(
      'Payment initiation is in progress; retry shortly',
      ERROR_CODES.PAYMENT_INITIATION_IN_PROGRESS,
      HttpStatus.CONFLICT,
    );
  }

  async status(
    orderNumber: string,
    rawToken?: string,
  ): Promise<PaymentAttemptResult> {
    const order = await this.orders.getAuthorizedForPayment(
      orderNumber,
      rawToken,
    );
    const latest = await this.payments.findLatest(order._id);
    if (!latest) this.notFound();
    const payment = await this.reconcile(latest.merchantOrderId, 'poll');
    const reconciledOrder = await this.orders.getAuthorizedForPayment(
      orderNumber,
      rawToken,
    );
    return this.result(payment, reconciledOrder.payment.status);
  }

  /** Trusted internal entrypoint: all paths confirm canonical provider status. */
  async reconcile(
    merchantOrderId: string,
    path: ReconciliationPath = 'poll',
  ): Promise<Payment> {
    const started = Date.now();
    let payment = await this.requirePayment(merchantOrderId);
    let providerState: string | null = null;
    try {
      if (terminal(payment.state)) {
        await this.recoverOrderEffect(payment);
        return this.requirePayment(merchantOrderId);
      }
      if (
        payment.state === PaymentAttemptState.CREATED &&
        !payment.dispatchStartedAt
      ) {
        payment = await this.dispatch(payment, path);
        return payment;
      }
      if (
        payment.state !== PaymentAttemptState.CREATED &&
        payment.state !== PaymentAttemptState.PENDING
      ) {
        throw new ApplicationException(
          'Invalid saved payment state',
          ERROR_CODES.PAYMENT_PERSISTENCE_CONFLICT,
          HttpStatus.CONFLICT,
        );
      }
      // Detailed status is needed for a genuine transaction ID; never substitute an order ID.
      const provider = await this.client.getOrderStatus(merchantOrderId, true);
      providerState = provider.state;
      if (
        payment.phonepeOrderId &&
        payment.phonepeOrderId !== provider.orderId
      ) {
        throw new ApplicationException(
          'Payment provider identity mismatch',
          ERROR_CODES.PAYMENT_PROVIDER_RESPONSE_INVALID,
          HttpStatus.BAD_GATEWAY,
        );
      }
      const now = new Date();
      const update: PaymentAttemptUpdate = {
        phonepeOrderId: provider.orderId,
        reconciledAt: now,
        lastProviderSnapshot: {
          orderId: provider.orderId,
          state: provider.state,
          amount: provider.amount,
        },
      };
      if (provider.expireAt !== undefined)
        update.expireAt = this.expiry(provider.expireAt);
      const expiry = update.expireAt ?? payment.expireAt;
      if (provider.state === 'COMPLETED') {
        const detail = provider.paymentDetails?.find(
          (item) => item.state === 'COMPLETED' && item.transactionId,
        );
        if (
          provider.amount !== payment.amount ||
          (detail?.amount !== undefined && detail.amount !== payment.amount)
        ) {
          update.state = PaymentAttemptState.FAILED;
          update.errorCode = ERROR_CODES.PAYMENT_AMOUNT_MISMATCH;
        } else {
          if (!detail?.transactionId)
            throw new ApplicationException(
              'Payment completion lacks transaction details',
              ERROR_CODES.PAYMENT_PROVIDER_RESPONSE_INVALID,
              HttpStatus.BAD_GATEWAY,
            );
          update.state = PaymentAttemptState.COMPLETED;
          update.transactionId = detail.transactionId;
          update.completedAt = now;
          update.paymentMode = detail.paymentMode;
          update.utr = detail.rail?.utr;
        }
      } else if (provider.state === 'FAILED') {
        update.state = PaymentAttemptState.FAILED;
        update.errorCode = this.safeCode(provider.errorCode);
        update.detailedErrorCode = this.safeCode(provider.detailedErrorCode);
      } else if (provider.state === 'PENDING') {
        update.state =
          expiry && expiry <= now
            ? PaymentAttemptState.EXPIRED
            : PaymentAttemptState.PENDING;
      } else {
        throw new ApplicationException(
          'Unsupported provider payment state',
          ERROR_CODES.PAYMENT_PROVIDER_RESPONSE_INVALID,
          HttpStatus.BAD_GATEWAY,
        );
      }
      const write = await this.payments.updateIfState(
        payment._id,
        payment.state,
        update,
      );
      payment = await this.requirePayment(merchantOrderId);
      // A losing CAS never applies effects from its own stale provider response.
      if (write.modifiedCount !== 1 && !terminal(payment.state)) {
        return payment;
      }
      if (terminal(payment.state)) await this.recoverOrderEffect(payment);
      return this.requirePayment(merchantOrderId);
    } catch (error) {
      this.logger.warn({
        operation: 'reconcile.failed',
        orderNumber: payment.orderNumber,
        merchantOrderId,
        attempt: payment.attempt,
        providerState,
        path,
        durationMs: Date.now() - started,
        errorCode: this.errorCode(error),
      });
      throw error;
    } finally {
      this.logger.log({
        operation: 'reconcile',
        orderNumber: payment.orderNumber,
        merchantOrderId,
        attempt: payment.attempt,
        providerState,
        state: payment.state,
        path,
        durationMs: Date.now() - started,
      });
    }
  }

  /** Internal service method only; scheduling/HTTP exposure is deliberately absent. */
  async reconcilePendingAttempts(
    olderThanMs = PAYMENT_SWEEP_AGE_MS,
    limit = PAYMENT_SWEEP_LIMIT,
  ): Promise<{ examined: number; succeeded: number; failed: number }> {
    if (
      !Number.isSafeInteger(olderThanMs) ||
      olderThanMs < 0 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 1000
    ) {
      throw new ApplicationException(
        'Invalid reconciliation batch parameters',
        'INVALID_RECONCILIATION_BATCH',
        HttpStatus.BAD_REQUEST,
      );
    }
    const candidates = await this.payments.findRecoveryCandidates(
      new Date(Date.now() - olderThanMs),
      limit,
    );
    candidates.sort(
      (a, b) =>
        a.createdAt.getTime() - b.createdAt.getTime() ||
        a._id.toString().localeCompare(b._id.toString()),
    );
    let succeeded = 0;
    let failed = 0;
    for (const payment of candidates) {
      const started = Date.now();
      let outcome = 'failed';
      let state = payment.state;
      try {
        const result = await this.reconcile(payment.merchantOrderId, 'sweep');
        state = result.state;
        outcome = 'succeeded';
        succeeded++;
      } catch {
        // reconcile logs safe per-attempt metadata. Never log the raw exception.
        failed++;
      } finally {
        // Also covers a candidate removed between selection and reconciliation lookup.
        this.logger.log({
          operation: 'reconcile.sweep.attempt',
          orderNumber: payment.orderNumber,
          merchantOrderId: payment.merchantOrderId,
          attempt: payment.attempt,
          state,
          path: 'sweep',
          outcome,
          durationMs: Date.now() - started,
        });
      }
    }
    return { examined: candidates.length, succeeded, failed };
  }

  private async dispatch(
    payment: Payment,
    path: ReconciliationPath = 'poll',
  ): Promise<Payment> {
    const started = Date.now();
    let providerState: string | null = null;
    const order = await this.orders.getForPayment(payment.orderId);
    this.requireSavedIdentity(payment, order, this.payableAmount(order));
    await this.orders.linkPhonePeAttempt(this.effect(payment));
    const claim = await this.payments.claimDispatch(payment._id, new Date());
    if (claim.modifiedCount !== 1)
      return this.requirePayment(payment.merchantOrderId);
    try {
      const redirect = new URL(this.config.redirectUrlBase);
      redirect.searchParams.set('orderNumber', payment.orderNumber);
      const response = await this.client.createPayment({
        merchantOrderId: payment.merchantOrderId,
        amount: payment.amount,
        expireAfter: this.config.paymentExpirySeconds,
        paymentFlow: {
          type: 'PG_CHECKOUT',
          merchantUrls: { redirectUrl: redirect.toString() },
        },
      });
      providerState = response.state;
      // First operation after /pay: durable provider ID, expiry and checkout URL.
      const saved = await this.payments.recordCheckout(
        payment._id,
        response.orderId,
        this.expiry(response.expireAt),
        response.redirectUrl,
      );
      const current = await this.requirePayment(payment.merchantOrderId);
      if (saved.modifiedCount !== 1 && !terminal(current.state)) {
        throw new ApplicationException(
          'Payment checkout persistence conflicted',
          ERROR_CODES.PAYMENT_PERSISTENCE_CONFLICT,
          HttpStatus.CONFLICT,
        );
      }
      if (terminal(current.state)) await this.recoverOrderEffect(current);
      if (terminal(current.state))
        return this.requirePayment(payment.merchantOrderId);
      return { ...current, tokenUrl: response.redirectUrl };
    } catch (error) {
      // A rejected/timeout /pay may be a duplicate ID or an unknown remote outcome.
      // Keep CREATED and its unique reservation; recovery uses status, never blind replay.
      this.logger.warn({
        operation: 'initiate.failed',
        orderNumber: payment.orderNumber,
        merchantOrderId: payment.merchantOrderId,
        attempt: payment.attempt,
        path,
        providerState,
        durationMs: Date.now() - started,
        errorCode: this.errorCode(error),
      });
      throw error;
    } finally {
      this.logger.log({
        operation: 'initiate',
        orderNumber: payment.orderNumber,
        merchantOrderId: payment.merchantOrderId,
        attempt: payment.attempt,
        path,
        providerState,
        durationMs: Date.now() - started,
      });
    }
  }

  private async recoverOrderEffect(payment: Payment): Promise<void> {
    if (payment.orderApplied) return;
    if (payment.state === PaymentAttemptState.COMPLETED) {
      if (!payment.transactionId || !payment.completedAt)
        throw new ApplicationException(
          'Completed payment requires recovery details',
          ERROR_CODES.PAYMENT_PERSISTENCE_CONFLICT,
          HttpStatus.CONFLICT,
        );
      await this.orders.confirmPhonePePayment(this.effect(payment));
    } else if (
      payment.state === PaymentAttemptState.FAILED ||
      payment.state === PaymentAttemptState.EXPIRED
    ) {
      await this.orders.failPhonePePayment(this.effect(payment));
    } else return;
    const saved = await this.payments.markOrderApplied(payment._id);
    if (saved.modifiedCount !== 1) {
      const current = await this.requirePayment(payment.merchantOrderId);
      if (!current.orderApplied || current.active)
        throw new ApplicationException(
          'Payment recovery marker conflicted',
          ERROR_CODES.PAYMENT_PERSISTENCE_CONFLICT,
          HttpStatus.CONFLICT,
        );
    }
  }

  private payableAmount(order: Order): number {
    const method = order.payment.method;
    if (!isOnlinePaymentMethod(method))
      throw new ApplicationException(
        'Order payment method is not supported',
        ERROR_CODES.PAYMENT_METHOD_NOT_SUPPORTED,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    if (
      order.payment.status === PaymentStatus.PAID ||
      order.payment.status === PaymentStatus.PARTIALLY_PAID
    )
      this.alreadyCompleted();
    if (
      order.status !== OrderStatus.PENDING ||
      ![PaymentStatus.PENDING, PaymentStatus.FAILED].includes(
        order.payment.status,
      )
    )
      throw new ApplicationException(
        'Order is not payable',
        ERROR_CODES.ORDER_NOT_PAYABLE,
        HttpStatus.CONFLICT,
      );
    const rupees = order.pricing.grandTotal;
    const amounts = calculateOrderPaymentAmounts(rupees, method);
    const amount = amounts.onlineAmountPaise;
    if (
      order.pricing.currency !== 'INR' ||
      !Number.isSafeInteger(rupees) ||
      !Number.isSafeInteger(amount) ||
      amount < MIN_PAYMENT_AMOUNT_PAISE ||
      !hasConsistentSavedPaymentAmounts(
        rupees,
        method,
        order.payment.onlineAmount,
        order.payment.codAmount,
      )
    )
      throw new ApplicationException(
        'Invalid saved payment amount',
        ERROR_CODES.INVALID_PAYMENT_AMOUNT,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    return amount;
  }

  private requireSavedIdentity(
    payment: Payment,
    order: Order,
    amount: number,
  ): void {
    if (
      !payment.orderId.equals(order._id) ||
      payment.orderNumber !== order.orderNumber ||
      payment.amount !== amount ||
      payment.currency !== 'INR'
    ) {
      throw new ApplicationException(
        'Payment does not match the saved Order',
        ERROR_CODES.PAYMENT_AMOUNT_MISMATCH,
        HttpStatus.CONFLICT,
      );
    }
  }

  private effect(payment: Payment): OrderPaymentEffect {
    return {
      orderId: payment.orderId,
      orderNumber: payment.orderNumber,
      merchantOrderId: payment.merchantOrderId,
      amountPaise: payment.amount,
      transactionId: payment.transactionId,
      paidAt: payment.completedAt,
    };
  }

  private result(
    payment: Payment,
    paymentStatus: PaymentStatus,
    includeCheckout = false,
  ): PaymentAttemptResult {
    return {
      merchantOrderId: payment.merchantOrderId,
      attempt: payment.attempt,
      state: payment.state,
      paymentStatus,
      amount: payment.amount,
      currency: payment.currency,
      expireAt: payment.expireAt,
      ...(includeCheckout && payment.tokenUrl
        ? { tokenUrl: payment.tokenUrl }
        : {}),
      pollIntervalMs: PAYMENT_POLL_INTERVAL_MS,
    };
  }

  private checkoutResult(payment: Payment): PaymentAttemptResult {
    if (payment.state === PaymentAttemptState.COMPLETED)
      this.alreadyCompleted();
    if (
      payment.state !== PaymentAttemptState.PENDING ||
      !payment.tokenUrl ||
      !payment.expireAt ||
      payment.expireAt <= new Date()
    ) {
      throw new ApplicationException(
        'Payment is being recovered; retry status shortly',
        ERROR_CODES.PAYMENT_INITIATION_IN_PROGRESS,
        HttpStatus.CONFLICT,
      );
    }
    return this.result(payment, PaymentStatus.PENDING, true);
  }

  private async requirePayment(id: string): Promise<Payment> {
    const payment = await this.payments.findByMerchantOrderId(id);
    if (!payment) this.notFound();
    return payment;
  }

  private expiry(value: number): Date {
    if (
      !Number.isSafeInteger(value) ||
      value <= 0 ||
      value > 8_640_000_000_000_000
    )
      throw new ApplicationException(
        'Invalid provider expiry',
        ERROR_CODES.PAYMENT_PROVIDER_RESPONSE_INVALID,
        HttpStatus.BAD_GATEWAY,
      );
    return new Date(value);
  }

  private safeCode(value?: string): string | undefined {
    return value && /^[A-Z][A-Z0-9_]{0,63}$/.test(value) ? value : undefined;
  }
  private errorCode(error: unknown): string {
    return error instanceof ApplicationException &&
      Object.values(ERROR_CODES).some((code) => code === error.errorCode)
      ? error.errorCode
      : 'PAYMENT_OPERATION_FAILED';
  }
  private isDuplicate(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 11000
    );
  }
  private alreadyCompleted(): never {
    throw new ApplicationException(
      'Order payment is already completed',
      ERROR_CODES.PAYMENT_ALREADY_COMPLETED,
      HttpStatus.CONFLICT,
    );
  }
  private notFound(): never {
    throw new ApplicationException(
      'Payment not found',
      ERROR_CODES.PAYMENT_NOT_FOUND,
      HttpStatus.NOT_FOUND,
    );
  }
}
