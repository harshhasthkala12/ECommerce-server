import { HttpStatus } from '@nestjs/common';
import { ApplicationException } from '../../../common/exceptions/application.exception';
import { OrderItem, OrderPricing } from '../interfaces/order.interface';

export function validateVariantPrice(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new ApplicationException(
      'Variant price is invalid: expected nonnegative integer INR rupees',
      'INVALID_VARIANT_PRICE',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
  return value;
}

export function lineSubtotal(price: number, quantity: number): number {
  const subtotal = price * quantity;
  if (!Number.isSafeInteger(subtotal) || subtotal < 0) {
    throw new ApplicationException(
      'Line total exceeds the supported range',
      'ORDER_TOTAL_OUT_OF_RANGE',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
  return subtotal;
}

/** All stored/returned amounts are integer INR rupees. Shipping uses pre-discount subtotal. */
export function calculateOrderPricing(
  items: OrderItem[],
  requestedDiscount = 0,
): OrderPricing {
  if (!Number.isSafeInteger(requestedDiscount) || requestedDiscount < 0) {
    throw new ApplicationException(
      'Order discount is invalid',
      'INVALID_ORDER_PRICING_CONFIG',
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }
  let subtotal = 0;
  for (const item of items) {
    subtotal += lineSubtotal(
      validateVariantPrice(item.variantSnapshot.price),
      item.quantity,
    );
    if (!Number.isSafeInteger(subtotal)) {
      throw new ApplicationException(
        'Order total exceeds the supported range',
        'ORDER_TOTAL_OUT_OF_RANGE',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
  }
  const shippingFee = subtotal < 999 ? 40 : 0;
  const beforeDiscount = subtotal + shippingFee;
  if (!Number.isSafeInteger(beforeDiscount)) {
    throw new ApplicationException(
      'Order total exceeds the supported range',
      'ORDER_TOTAL_OUT_OF_RANGE',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
  // A flat promotion discounts merchandise only, never creates a negative payable.
  const discount = Math.min(requestedDiscount, subtotal);
  return {
    currency: 'INR',
    subtotal,
    shippingFee,
    discount,
    grandTotal: beforeDiscount - discount,
  };
}
