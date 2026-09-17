import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { ApplicationException } from '../../../common/exceptions/application.exception';
import { AppliedDiscount, OrderItem } from '../interfaces/order.interface';
import { calculateOrderPricing } from '../utils/order-pricing.util';

interface DiscountRecord extends AppliedDiscount {
  status: string;
  startAt: Date;
  endAt: Date;
}

@Injectable()
export class OrderDiscountService {
  private readonly secret: string;
  constructor(
    @InjectConnection() private readonly connection: Connection,
    config: ConfigService,
  ) {
    this.secret = config.getOrThrow<string>('orderAccessSecret');
  }

  async quote(code: string, sessionId: string, items: OrderItem[]) {
    const record = await this.connection
      .collection<DiscountRecord>('discounts')
      .findOne(
        { title: code },
        {
          collation: { locale: 'simple' },
          projection: {
            _id: 0,
            discountId: 1,
            title: 1,
            discountMode: 1,
            discountType: 1,
            value: 1,
            status: 1,
            startAt: 1,
            endAt: 1,
          },
        },
      );
    if (!record || record.title !== code)
      this.fail('Invalid discount code', 'DISCOUNT_NOT_FOUND');
    if (record.status === 'STOPPED')
      this.fail('This discount code is inactive', 'DISCOUNT_STOPPED');
    if (record.status === 'EXPIRED')
      this.fail('This discount has expired', 'DISCOUNT_EXPIRED');
    if (record.status === 'SCHEDULED')
      this.fail('This discount is not active yet', 'DISCOUNT_SCHEDULED');
    const start = new Date(record.startAt).getTime();
    const end = new Date(record.endAt).getTime();
    const now = Date.now();
    if (
      record.status !== 'ACTIVE' ||
      record.startAt == null ||
      record.endAt == null ||
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start > now ||
      end < now
    ) {
      this.fail('This discount is unavailable', 'DISCOUNT_UNAVAILABLE');
    }
    if (
      typeof record.discountId !== 'string' ||
      !record.discountId.trim() ||
      !['FLAT', 'UPTO'].includes(record.discountMode) ||
      !['AMOUNT', 'PERCENTAGE'].includes(record.discountType) ||
      !Number.isSafeInteger(record.value) ||
      record.value < 0 ||
      (record.discountType === 'PERCENTAGE' && record.value > 100)
    ) {
      this.fail('This discount is unavailable', 'DISCOUNT_UNAVAILABLE');
    }
    const appliedDiscount: AppliedDiscount = {
      discountId: record.discountId,
      title: record.title,
      discountMode: record.discountMode,
      discountType: record.discountType,
      value: record.value,
    };
    const selection =
      record.discountMode === 'UPTO'
        ? this.stableRandom(sessionId, appliedDiscount)
        : record.value;
    const subtotal = calculateOrderPricing(items).subtotal;
    // Floor fractional percentage rupees (699 * 50% => 349), with exact integer arithmetic.
    const amount =
      record.discountType === 'AMOUNT'
        ? selection
        : Number((BigInt(subtotal) * BigInt(selection)) / 100n);
    const pricing = calculateOrderPricing(items, amount);
    const lines = items
      .map((item) => [item.variantSnapshot.sku, item.quantity])
      .sort((a, b) => {
        const left = JSON.stringify(a),
          right = JSON.stringify(b);
        return left < right ? -1 : left > right ? 1 : 0;
      });
    const signed = JSON.stringify([
      sessionId,
      lines,
      pricing,
      appliedDiscount,
      start,
      end,
    ]);
    const discountQuote =
      sessionId +
      '.' +
      this.mac('order-discount-quote:v1:', signed).toString('base64url');
    return { pricing, appliedDiscount, discountQuote };
  }

  async resolve(
    code: string | undefined,
    token: string | undefined,
    items: OrderItem[],
  ) {
    if (code === undefined && token === undefined) return undefined;
    if (
      !code ||
      !token ||
      !/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}\.[A-Za-z0-9_-]{43}$/i.test(
        token,
      )
    ) {
      this.fail(
        'Please apply the discount code before placing your order',
        'DISCOUNT_QUOTE_REQUIRED',
      );
    }
    const quote = await this.quote(code, token.split('.')[0]!, items);
    const actual = Buffer.from(token);
    const expected = Buffer.from(quote.discountQuote);
    if (
      actual.length !== expected.length ||
      !timingSafeEqual(actual, expected)
    ) {
      this.fail(
        'Discount details have changed. Please apply the code again',
        'DISCOUNT_QUOTE_INVALID',
      );
    }
    return quote;
  }

  /** Cryptographic, deterministic per checkout/code; rejection sampling avoids modulo bias. */
  private stableRandom(sessionId: string, discount: AppliedDiscount): number {
    const range = BigInt(discount.value) + 1n;
    const space = 1n << 256n;
    const limit = space - (space % range);
    for (let counter = 0; ; counter++) {
      const value = BigInt(
        '0x' +
          this.mac(
            'order-discount-random:v1:',
            JSON.stringify([sessionId, discount, counter]),
          ).toString('hex'),
      );
      if (value < limit) return Number(value % range);
    }
  }
  private mac(domain: string, value: string): Buffer {
    return createHmac('sha256', this.secret)
      .update(domain)
      .update(value)
      .digest();
  }
  private fail(message: string, code: string): never {
    throw new ApplicationException(message, code, HttpStatus.BAD_REQUEST);
  }
}
