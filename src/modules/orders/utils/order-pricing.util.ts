import { HttpStatus } from '@nestjs/common';
import { ApplicationException } from '../../../common/exceptions/application.exception';
import { OrderItem, OrderPricing } from '../interfaces/order.interface';

export function variantPriceToPaise(value: number): number {
  const paise = Math.round(value * 100);
  if (
    typeof value !== 'number' ||
    value < 0 ||
    !Number.isSafeInteger(paise) ||
    Math.abs(value * 100 - paise) > 1e-7
  ) {
    throw new ApplicationException(
      'Variant price is invalid: expected INR rupees with at most two decimal places',
      'INVALID_VARIANT_PRICE',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
  return paise;
}

export function lineSubtotal(pricePaise: number, quantity: number): number {
  const subtotal = pricePaise * quantity;
  if (!Number.isSafeInteger(subtotal) || subtotal < 0) {
    throw new ApplicationException(
      'Line total exceeds the supported range',
      'ORDER_TOTAL_OUT_OF_RANGE',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
  return subtotal;
}

/** Configured adjustments and all returned amounts are integer INR paise. */
export function calculateOrderPricing(
  items: OrderItem[],
  shippingFee: number,
  configuredDiscount: number,
): OrderPricing {
  if (
    !Number.isSafeInteger(shippingFee) ||
    shippingFee < 0 ||
    !Number.isSafeInteger(configuredDiscount) ||
    configuredDiscount < 0
  ) {
    throw new ApplicationException(
      'Order shipping or discount configuration is invalid',
      'INVALID_ORDER_PRICING_CONFIG',
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }
  let subtotal = 0;
  for (const item of items) {
    subtotal += lineSubtotal(item.variantSnapshot.price, item.quantity);
    if (!Number.isSafeInteger(subtotal)) {
      throw new ApplicationException(
        'Order total exceeds the supported range',
        'ORDER_TOTAL_OUT_OF_RANGE',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
  }
  const beforeDiscount = subtotal + shippingFee;
  if (!Number.isSafeInteger(beforeDiscount)) {
    throw new ApplicationException(
      'Order total exceeds the supported range',
      'ORDER_TOTAL_OUT_OF_RANGE',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
  // A flat promotion discounts merchandise only, never creates a negative payable.
  const discount = Math.min(configuredDiscount, subtotal);
  return {
    currency: 'INR',
    subtotal,
    shippingFee,
    discount,
    grandTotal: beforeDiscount - discount,
  };
}
