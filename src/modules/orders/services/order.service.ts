import { HttpStatus, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isURL } from 'class-validator';
import { createHash } from 'node:crypto';
import { Model, Types } from 'mongoose';
import { ApplicationException } from '../../../common/exceptions/application.exception';
import { PRODUCT_STATUS } from '../../../common/constants/product-status.constant';
import {
  paginate,
  PaginatedResult,
} from '../../../shared/helpers/pagination.helper';
import { generateOrderNumber } from '../../../shared/utils/order-number.util';
import { Product, ProductDocument } from '../../product/schemas/product.schema';
import { CreateOrderDto, CreateOrderItemDto } from '../dto/create-order.dto';
import { OrderQueryDto } from '../dto/order-query.dto';
import {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
} from '../enums/order-status.enum';
import { ORDER_STATUS_TRANSITIONS } from '../constants/order-status-transitions.constant';
import type { OrderPaymentEffect } from '../interfaces/order-payment-effect.interface';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';
import { OrderMapper } from '../mappers/order.mapper';
import {
  OrderItem,
  OrderItemCustomization,
} from '../interfaces/order.interface';
import { OrderRepository } from '../repositories/order.repository';
import { Order, OrderDocument } from '../schemas/order.schema';
import { OrderAccessService } from './order-access.service';
import { OrderDiscountService } from './order-discount.service';
import { ValidateDiscountDto } from '../dto/validate-discount.dto';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { CustomerService } from '../../customers/services/customer.service';
import { OrderEmailService } from '../../notifications/services/order-email.service';
import {
  MAX_ORDER_QUANTITY,
  SPOTIFY_LINK_PATTERN,
  UPLOADED_IMAGE_URL_OPTIONS,
} from '../constants/order.constants';
import {
  calculateOrderPricing,
  lineSubtotal,
  validateVariantPrice,
} from '../utils/order-pricing.util';
import {
  calculateOrderPaymentAmounts,
  completedPaymentStatus,
  hasConsistentSavedPaymentAmounts,
  isOnlinePaymentMethod,
  OnlinePaymentMethod,
} from '../utils/order-payment.util';

type CheckoutProduct = Pick<
  Product,
  'variants' | 'status' | 'isAvailable' | 'customization'
>;
type CheckoutVariant = CheckoutProduct['variants'][number];

@Injectable()
export class OrderService {
  private readonly logger = new Logger(OrderService.name);
  constructor(
    private readonly orders: OrderRepository,
    private readonly access: OrderAccessService,
    private readonly customers: CustomerService,
    @InjectModel(Product.name)
    private readonly products: Model<ProductDocument>,
    private readonly discounts: OrderDiscountService,
    @Optional()
    private readonly orderEmails?: OrderEmailService,
  ) {}

  async create(
    dto: CreateOrderDto,
    idempotencyKey: string,
    suppliedToken?: string,
    user?: AuthenticatedUser,
  ): Promise<{ order: Record<string, unknown>; accessToken: string }> {
    const rawToken = suppliedToken
      ? this.access.require(suppliedToken).raw
      : this.access.derive(idempotencyKey);
    const accessTokenHash = this.access.hash(rawToken);
    const idempotencyKeyHash = this.access.hash(idempotencyKey);
    const requestFingerprint = this.fingerprint(dto);
    const existing = await this.orders.findByIdempotency(
      accessTokenHash,
      idempotencyKeyHash,
    );
    if (existing)
      return this.replay(existing, requestFingerprint, rawToken, user);

    const items = await this.resolveItems(dto.items);
    const discount = await this.discounts.resolve(
      dto.discountCode,
      dto.discountQuote,
      items,
    );
    const pricing = discount?.pricing ?? calculateOrderPricing(items);
    const paymentAmounts = calculateOrderPaymentAmounts(
      pricing.grandTotal,
      dto.paymentMethod,
    );
    const now = new Date();
    const data: Partial<Order> = {
      accessTokenHash,
      idempotencyKeyHash,
      requestFingerprint,
      customer: {
        customerId: user ? new Types.ObjectId(user.customerId) : undefined,
        guestPhone: dto.customer.phone,
        guestEmail: dto.customer.email,
        customerName: dto.customer.name,
      },
      items,
      pricing,
      ...(discount ? { appliedDiscount: discount.appliedDiscount } : {}),
      shipping: dto.shipping,
      billing: dto.billing ?? dto.shipping,
      payment: {
        method: dto.paymentMethod,
        status: PaymentStatus.PENDING,
        onlineAmount: paymentAmounts.onlineAmount,
        codAmount: paymentAmounts.codAmount,
      },
      status: OrderStatus.PENDING,
      timeline: [{ status: OrderStatus.PENDING, timestamp: now }],
      metadata: dto.metadata ?? {},
    };
    // Retry only public-number collisions; idempotency races always re-read/replay.
    for (let attempt = 0; attempt < 3; attempt++) {
      let order: OrderDocument;
      try {
        order = await this.orders.create({
          ...data,
          orderNumber: generateOrderNumber(now),
        });
      } catch (error: unknown) {
        if (this.isDuplicate(error)) {
          const duplicate = await this.orders.findByIdempotency(
            accessTokenHash,
            idempotencyKeyHash,
          );
          if (duplicate)
            return this.replay(duplicate, requestFingerprint, rawToken, user);
          if (this.isOrderNumberCollision(error) && attempt < 2) continue;
          throw new ApplicationException(
            'Order uniqueness conflict; retry with the same Idempotency-Key',
            'ORDER_CREATE_CONFLICT',
            HttpStatus.CONFLICT,
          );
        }
        this.logger.error(
          'Order insert failed',
          error instanceof Error ? error.stack : undefined,
        );
        throw new ApplicationException(
          'Unable to save order; retry with the same Idempotency-Key',
          'ORDER_CREATE_FAILED',
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      }
      await this.linkCustomer(order, user);
      if (order.payment.method === PaymentMethod.COD && this.orderEmails) {
        await this.orderEmails.enqueueAndDispatchOrderConfirmation(order);
      }
      return { order: OrderMapper.toResponse(order), accessToken: rawToken };
    }
    throw new ApplicationException(
      'Unable to allocate an order number',
      'ORDER_CREATE_CONFLICT',
      HttpStatus.CONFLICT,
    );
  }

  async validateDiscount(dto: ValidateDiscountDto) {
    return this.discounts.quote(
      dto.discountCode,
      dto.checkoutSessionId,
      await this.resolveItems(dto.items),
    );
  }

  private async resolveItems(
    inputs: CreateOrderItemDto[],
  ): Promise<OrderItem[]> {
    const skus = [...new Set(inputs.map((item) => item.variantSku))];
    const products = await this.products
      .find({ 'variants.sku': { $in: skus } })
      .select('variants status isAvailable customization')
      .lean<CheckoutProduct[]>()
      .exec();
    const bySku = new Map<
      string,
      { product: CheckoutProduct; variant: CheckoutVariant }
    >();
    for (const product of products) {
      for (const sku of skus) {
        const matching = product.variants.filter(
          (variant) => variant.sku === sku,
        );
        if (!matching.length) continue;
        if (bySku.has(sku) || matching.length > 1) {
          throw new ApplicationException(
            'Catalog contains duplicate variant SKUs',
            'DUPLICATE_VARIANT_SKU',
            HttpStatus.INTERNAL_SERVER_ERROR,
          );
        }
        const variant =
          product.variants.find(
            (variant) => variant.sku === sku && variant.isActive,
          ) ?? matching[0]!;
        bySku.set(sku, { product, variant });
      }
    }
    return inputs.map((input) =>
      this.snapshot(input, bySku.get(input.variantSku)),
    );
  }

  async list(
    rawToken: string | undefined,
    query: OrderQueryDto,
  ): Promise<PaginatedResult<Record<string, unknown>>> {
    const { hash } = this.access.require(rawToken);
    const result = await this.orders.list(hash, query);
    return paginate(
      result.items.map((order) => OrderMapper.toResponse(order)),
      result.total,
      query,
    );
  }

  async detail(
    orderNumber: string,
    rawToken?: string,
  ): Promise<Record<string, unknown>> {
    const { hash } = this.access.require(rawToken);
    const order = await this.orders.findAuthorized(orderNumber, hash);
    if (!order)
      throw new ApplicationException(
        'Order not found',
        'ORDER_NOT_FOUND',
        HttpStatus.NOT_FOUND,
      );
    return OrderMapper.toResponse(order);
  }

  /** Internal snapshot; preserves the existing guest-token database scope. */
  async getAuthorizedForPayment(
    orderNumber: string,
    rawToken?: string,
  ): Promise<Order> {
    const { hash } = this.access.require(rawToken);
    const order = await this.orders.findAuthorized(orderNumber, hash);
    if (!order)
      throw new ApplicationException(
        'Order not found',
        'ORDER_NOT_FOUND',
        HttpStatus.NOT_FOUND,
      );
    return order;
  }

  async getForPayment(id: Types.ObjectId): Promise<Order> {
    const order = await this.orders.findForPayment(id);
    if (!order)
      throw new ApplicationException(
        'Order not found',
        'ORDER_NOT_FOUND',
        HttpStatus.NOT_FOUND,
      );
    return order;
  }

  async linkPhonePeAttempt(effect: OrderPaymentEffect): Promise<void> {
    const current = await this.getForPayment(effect.orderId);
    const method = this.requireMatchingOnlinePayment(current, effect);
    const result = await this.orders.linkPhonePeAttempt(effect, method);
    if (result.modifiedCount === 1) return;
    const latest = await this.getForPayment(effect.orderId);
    if (
      latest.orderNumber === effect.orderNumber &&
      latest.status === OrderStatus.PENDING &&
      latest.payment.method === method &&
      latest.payment.status === PaymentStatus.PENDING &&
      latest.payment.merchantOrderId === effect.merchantOrderId &&
      this.matchesOnlineAmount(latest, effect.amountPaise)
    )
      return;
    throw new ApplicationException(
      'Order is no longer payable',
      ERROR_CODES.ORDER_NOT_PAYABLE,
      HttpStatus.CONFLICT,
    );
  }

  /** Validates the declared map and applies status/payment/timeline in one write. */
  async confirmPhonePePayment(effect: OrderPaymentEffect): Promise<boolean> {
    const current = await this.getForPayment(effect.orderId);
    const method = this.requireMatchingOnlinePayment(current, effect);
    const paymentStatus = completedPaymentStatus(method);
    if (this.isAppliedPhonePePayment(current, effect, method, paymentStatus)) {
      if (this.orderEmails) {
        await this.orderEmails.enqueueAndDispatchByOrderId(effect.orderId);
      }
      return false;
    }
    if (
      !effect.transactionId ||
      !effect.paidAt ||
      !Number.isFinite(effect.paidAt.getTime()) ||
      current.orderNumber !== effect.orderNumber
    ) {
      throw new ApplicationException(
        'Payment does not match the saved Order',
        ERROR_CODES.PAYMENT_AMOUNT_MISMATCH,
        HttpStatus.CONFLICT,
      );
    }
    this.requirePhonePeTransition(current.status);
    const result = await this.orders.confirmPhonePePayment(
      effect,
      current.status,
      method,
      paymentStatus,
    );
    if (result.modifiedCount === 1) {
      if (this.orderEmails) {
        await this.orderEmails.enqueueAndDispatchByOrderId(effect.orderId);
      }
      return true;
    }
    if (
      this.isAppliedPhonePePayment(
        await this.getForPayment(effect.orderId),
        effect,
        method,
        paymentStatus,
      )
    ) {
      if (this.orderEmails) {
        await this.orderEmails.enqueueAndDispatchByOrderId(effect.orderId);
      }
      return false;
    }
    throw new ApplicationException(
      'Order payment update conflicted; reconciliation will retry',
      ERROR_CODES.PAYMENT_PERSISTENCE_CONFLICT,
      HttpStatus.CONFLICT,
    );
  }

  async failPhonePePayment(effect: OrderPaymentEffect): Promise<void> {
    const current = await this.getForPayment(effect.orderId);
    const method = this.requireMatchingOnlinePayment(current, effect);
    const result = await this.orders.failPhonePePayment(effect, method);
    if (result.modifiedCount === 1) return;
    const latest = await this.getForPayment(effect.orderId);
    if (
      latest.orderNumber === effect.orderNumber &&
      latest.payment.method === method &&
      latest.payment.merchantOrderId === effect.merchantOrderId &&
      (latest.payment.status === PaymentStatus.FAILED ||
        latest.payment.status === completedPaymentStatus(method))
    )
      return;
    throw new ApplicationException(
      'Order payment update conflicted; reconciliation will retry',
      ERROR_CODES.PAYMENT_PERSISTENCE_CONFLICT,
      HttpStatus.CONFLICT,
    );
  }

  private requirePhonePeTransition(from: OrderStatus): void {
    if (
      from !== OrderStatus.PENDING ||
      !ORDER_STATUS_TRANSITIONS[from].includes(OrderStatus.CONFIRMED)
    )
      throw new ApplicationException(
        'Invalid Order status transition',
        ERROR_CODES.INVALID_ORDER_STATUS_TRANSITION,
        HttpStatus.CONFLICT,
      );
  }

  private isAppliedPhonePePayment(
    order: Order,
    effect: OrderPaymentEffect,
    method: OnlinePaymentMethod,
    paymentStatus: PaymentStatus,
  ): boolean {
    return (
      order.orderNumber === effect.orderNumber &&
      order.payment.method === method &&
      order.payment.status === paymentStatus &&
      order.payment.merchantOrderId === effect.merchantOrderId &&
      order.payment.transactionId === effect.transactionId &&
      !!order.payment.paidAt &&
      order.payment.paidAt.getTime() === effect.paidAt?.getTime()
    );
  }

  private requireMatchingOnlinePayment(
    order: Order,
    effect: OrderPaymentEffect,
  ): OnlinePaymentMethod {
    const method = order.payment.method;
    if (
      !isOnlinePaymentMethod(method) ||
      order.pricing.currency !== 'INR' ||
      !this.matchesOnlineAmount(order, effect.amountPaise)
    ) {
      throw new ApplicationException(
        'Payment does not match the saved Order',
        ERROR_CODES.PAYMENT_AMOUNT_MISMATCH,
        HttpStatus.CONFLICT,
      );
    }
    return method;
  }

  private matchesOnlineAmount(order: Order, amountPaise: number): boolean {
    const method = order.payment.method;
    if (!isOnlinePaymentMethod(method)) return false;
    const amounts = calculateOrderPaymentAmounts(
      order.pricing.grandTotal,
      method,
    );
    return (
      Number.isSafeInteger(amounts.onlineAmountPaise) &&
      amounts.onlineAmountPaise === amountPaise &&
      hasConsistentSavedPaymentAmounts(
        order.pricing.grandTotal,
        method,
        order.payment.onlineAmount,
        order.payment.codAmount,
      )
    );
  }

  private snapshot(
    input: CreateOrderDto['items'][number],
    source?: { product: CheckoutProduct; variant: CheckoutVariant },
  ): OrderItem {
    if (!source)
      throw new ApplicationException(
        'Variant not found',
        'VARIANT_NOT_FOUND',
        HttpStatus.NOT_FOUND,
      );
    const { product, variant } = source;
    if (product.status !== PRODUCT_STATUS.ACTIVE || !product.isAvailable)
      throw new ApplicationException(
        'Product unavailable',
        'PRODUCT_UNAVAILABLE',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    if (!variant.isActive)
      throw new ApplicationException(
        'Variant inactive',
        'VARIANT_INACTIVE',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    // Legacy documents have no flag; absence preserves the previous available behavior.
    if (variant.isAvailable === false)
      throw new ApplicationException(
        'Variant unavailable',
        'VARIANT_UNAVAILABLE',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    if (
      !Number.isInteger(input.quantity) ||
      input.quantity < 1 ||
      input.quantity > MAX_ORDER_QUANTITY
    )
      throw new ApplicationException(
        'Quantity must be an integer between 1 and 100',
        'INVALID_ORDER_QUANTITY',
        HttpStatus.BAD_REQUEST,
      );
    const customization = this.customization(
      input.customization,
      product.customization,
    );
    const price = validateVariantPrice(variant.price);
    return {
      variantSnapshot: {
        sku: variant.sku,
        name: variant.name,
        price,
        attributes:
          variant.attributes instanceof Map
            ? Object.fromEntries(variant.attributes as Map<string, string>)
            : { ...variant.attributes },
        ...(variant.imageUrl ? { imageUrl: variant.imageUrl } : {}),
      },
      quantity: input.quantity,
      subtotal: lineSubtotal(price, input.quantity),
      ...(customization !== undefined ? { customization } : {}),
    };
  }

  private customization(
    requested: OrderItemCustomization | undefined,
    allowed: Product['customization'],
  ): OrderItemCustomization | undefined {
    if (requested === undefined) return undefined;
    if (
      requested === null ||
      typeof requested !== 'object' ||
      Array.isArray(requested)
    )
      throw new ApplicationException(
        'Customization must be an object',
        'INVALID_CUSTOMIZATION',
        HttpStatus.BAD_REQUEST,
      );
    const result: OrderItemCustomization = {};
    if (requested.text !== undefined) {
      if (allowed?.text !== true) this.unsupportedCustomization('text');
      if (typeof requested.text !== 'string')
        throw new ApplicationException(
          'Customization text must be a string',
          'INVALID_CUSTOMIZATION',
          HttpStatus.BAD_REQUEST,
        );
      result.text = requested.text;
    }
    if (requested.image !== undefined) {
      if (allowed?.images !== true) this.unsupportedCustomization('image');
      if (
        typeof requested.image !== 'string' ||
        !isURL(requested.image, UPLOADED_IMAGE_URL_OPTIONS)
      )
        throw new ApplicationException(
          'Image upload missing: provide an uploaded HTTPS image URL',
          'IMAGE_UPLOAD_MISSING',
          HttpStatus.BAD_REQUEST,
        );
      result.image = requested.image;
    }
    if (requested.spotifyLink !== undefined) {
      if (allowed?.spotifyLink !== true)
        this.unsupportedCustomization('spotifyLink');
      if (
        typeof requested.spotifyLink !== 'string' ||
        !SPOTIFY_LINK_PATTERN.test(requested.spotifyLink) ||
        !isURL(requested.spotifyLink, UPLOADED_IMAGE_URL_OPTIONS)
      )
        throw new ApplicationException(
          'Invalid Spotify link',
          'INVALID_SPOTIFY_LINK',
          HttpStatus.BAD_REQUEST,
        );
      result.spotifyLink = requested.spotifyLink;
    }
    return result;
  }

  private unsupportedCustomization(field: string): never {
    throw new ApplicationException(
      `Customization not supported: ${field}`,
      'CUSTOMIZATION_NOT_SUPPORTED',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }

  private fingerprint(dto: CreateOrderDto): string {
    return createHash('sha256').update(this.canonical(dto)).digest('hex');
  }
  private canonical(value: unknown): string {
    if (Array.isArray(value))
      return `[${value.map((item) => this.canonical(item)).join(',')}]`;
    if (value !== null && typeof value === 'object')
      return `{${Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => `${JSON.stringify(key)}:${this.canonical(item)}`)
        .join(',')}}`;
    return JSON.stringify(value) ?? 'null';
  }

  private async replay(
    order: Order,
    fingerprint: string,
    token: string,
    user?: AuthenticatedUser,
  ) {
    if (order.requestFingerprint !== fingerprint)
      throw new ApplicationException(
        'Idempotency-Key was already used with a different request',
        'IDEMPOTENCY_CONFLICT',
        HttpStatus.CONFLICT,
      );
    await this.linkCustomer(order, user);
    return { order: OrderMapper.toResponse(order), accessToken: token };
  }

  private async linkCustomer(
    order: Order,
    user?: AuthenticatedUser,
  ): Promise<void> {
    if (!user || order.customer.customerId?.toString() !== user.customerId)
      return;
    try {
      await this.customers.addOrder(user.customerId, order._id);
    } catch (error: unknown) {
      // Order is committed. Do not misreport checkout as failed or transfer ownership.
      this.logger.error(
        `Customer history linkage failed for ${order.orderNumber}; same-owner replay can repair it`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  private isDuplicate(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: number }).code === 11000
    );
  }
  private isOrderNumberCollision(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'keyPattern' in error &&
      (error as { keyPattern?: { orderNumber?: number } }).keyPattern
        ?.orderNumber === 1
    );
  }
}
