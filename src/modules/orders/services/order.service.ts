import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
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
import { CreateOrderDto } from '../dto/create-order.dto';
import { OrderQueryDto } from '../dto/order-query.dto';
import { OrderStatus, PaymentStatus } from '../enums/order-status.enum';
import { OrderMapper } from '../mappers/order.mapper';
import { OrderItem } from '../interfaces/order.interface';
import { OrderRepository } from '../repositories/order.repository';
import { OrderAccessService } from './order-access.service';
import { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { CustomerService } from '../../customers/services/customer.service';

type CheckoutProduct = Omit<Product, 'variants'> & {
  _id: Types.ObjectId;
  variants: Array<Product['variants'][number] & { _id?: Types.ObjectId }>;
};

@Injectable()
export class OrderService {
  constructor(
    private readonly orders: OrderRepository,
    private readonly access: OrderAccessService,
    private readonly customers: CustomerService,
    @InjectModel(Product.name)
    private readonly products: Model<ProductDocument>,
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

    const ids = [...new Set(dto.items.map((item) => item.productId))];
    const products = await this.products
      .find({ _id: { $in: ids.map((id) => new Types.ObjectId(id)) } })
      .select(
        '_id name slug images variants pricing status isAvailable customization',
      )
      .lean<CheckoutProduct[]>()
      .exec();
    const byId = new Map(
      products.map((product) => [product._id.toString(), product]),
    );
    const items = dto.items.map((input, index) =>
      this.snapshot(input, byId.get(input.productId), index),
    );
    const subtotal = items.reduce((sum, item) => sum + item.subtotal, 0);
    if (!Number.isSafeInteger(subtotal))
      throw new ApplicationException(
        'Order total exceeds the supported range',
        'ORDER_TOTAL_OUT_OF_RANGE',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    const now = new Date();
    try {
      const order = await this.orders.create({
        orderNumber: generateOrderNumber(now),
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
        pricing: {
          currency: 'INR',
          subtotal,
          discount: 0,
          shippingFee: 0,
          grandTotal: subtotal,
        },
        shipping: dto.shipping,
        billing: dto.billing ?? dto.shipping,
        payment: { method: dto.paymentMethod, status: PaymentStatus.PENDING },
        status: OrderStatus.PENDING,
        timeline: [{ status: OrderStatus.PENDING, timestamp: now }],
        metadata: dto.metadata ?? {},
      });
      if (user) await this.customers.addOrder(user.customerId, order._id);
      return { order: OrderMapper.toResponse(order), accessToken: rawToken };
    } catch (error: unknown) {
      if (this.isDuplicate(error)) {
        const duplicate = await this.orders.findByIdempotency(
          accessTokenHash,
          idempotencyKeyHash,
        );
        if (duplicate)
          return this.replay(duplicate, requestFingerprint, rawToken, user);
      }
      throw new ApplicationException(
        'Unable to create order',
        'ORDER_CREATE_FAILED',
        HttpStatus.CONFLICT,
      );
    }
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
  private snapshot(
    input: CreateOrderDto['items'][number],
    product: CheckoutProduct | undefined,
    index: number,
  ): OrderItem {
    if (!product)
      throw new ApplicationException(
        `Product at item ${index} was not found`,
        'PRODUCT_NOT_FOUND',
        HttpStatus.NOT_FOUND,
      );
    if (product.status !== PRODUCT_STATUS.ACTIVE || !product.isAvailable)
      throw new ApplicationException(
        `Product ${input.productId} is unavailable`,
        'PRODUCT_UNAVAILABLE',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    const allowed = product.customization ?? {};
    const requested = input.customization;
    if (requested?.text !== undefined && allowed.text !== true)
      throw new ApplicationException(
        'Text customization is not allowed',
        'TEXT_CUSTOMIZATION_NOT_ALLOWED',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    if (requested?.images !== undefined && allowed.images !== true)
      throw new ApplicationException(
        'Image customization is not allowed',
        'IMAGE_CUSTOMIZATION_NOT_ALLOWED',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    if (requested?.spotifyLink !== undefined && allowed.spotifyLink !== true)
      throw new ApplicationException(
        'Spotify customization is not allowed',
        'SPOTIFY_CUSTOMIZATION_NOT_ALLOWED',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    let variant: CheckoutProduct['variants'][number] | undefined;
    if (input.variantId) {
      variant = product.variants.find(
        (candidate) => candidate._id?.toString() === input.variantId,
      );
      if (!variant || !variant.isActive)
        throw new ApplicationException(
          `Variant ${input.variantId} is unavailable`,
          'VARIANT_UNAVAILABLE',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
    }
    const unitPrice = this.toPaise(
      variant?.price ?? product.pricing,
      input.productId,
    );
    return {
      productId: product._id,
      variantId: variant?._id,
      name: variant ? `${product.name} - ${variant.name}` : product.name,
      slug: product.slug,
      imageUrl: variant?.imageUrl ?? this.primaryImageUrl(product.images),
      quantity: input.quantity,
      unitPrice,
      subtotal: this.safeMultiply(unitPrice, input.quantity),
      attributes: variant?.attributes,
      ...(requested !== undefined ? { customization: requested } : {}),
    };
  }
  private primaryImageUrl(images: Product['images']): string | undefined {
    return images.reduce<Product['images'][number] | undefined>(
      (primary, image) =>
        primary === undefined || image.position < primary.position
          ? image
          : primary,
      undefined,
    )?.url;
  }
  private toPaise(value: number, productId: string): number {
    const paise = Math.round(value * 100);
    if (
      !Number.isSafeInteger(paise) ||
      paise < 0 ||
      Math.abs(value * 100 - paise) > 1e-7
    )
      throw new ApplicationException(
        `Product ${productId} has invalid pricing`,
        'INVALID_PRODUCT_PRICE',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    return paise;
  }
  private safeMultiply(unitPrice: number, quantity: number): number {
    const result = unitPrice * quantity;
    if (!Number.isSafeInteger(result))
      throw new ApplicationException(
        'Line total exceeds the supported range',
        'ORDER_TOTAL_OUT_OF_RANGE',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    return result;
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
  private replay(
    order: import('../schemas/order.schema').Order,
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
    const result = { order: OrderMapper.toResponse(order), accessToken: token };
    if (!user) return result;
    return this.customers
      .addOrder(user.customerId, order._id)
      .then(() => result);
  }
  private isDuplicate(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: number }).code === 11000
    );
  }
}
