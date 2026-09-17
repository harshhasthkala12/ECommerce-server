import { OrderItem } from '../interfaces/order.interface';
import {
  calculateOrderPricing,
  lineSubtotal,
  validateVariantPrice,
} from './order-pricing.util';

function item(price: number, quantity = 1): OrderItem {
  return {
    variantSnapshot: {
      sku: 'TEST-SKU',
      name: 'Variant',
      price,
      attributes: {},
    },
    quantity,
    subtotal: lineSubtotal(price, quantity),
  };
}
describe('Order pricing: integer INR rupees everywhere', () => {
  it.each([
    [599, 599],
    [349, 349],
    [0, 0],
    [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
  ])('preserves %s rupees without conversion', (rupees, expected) => {
    expect(validateVariantPrice(rupees)).toBe(expected);
  });
  it.each([-0.001, 1.001, 10.25, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
    'rejects unsupported source price %s',
    (price) => {
      expect(() => validateVariantPrice(price)).toThrow();
    },
  );
  it('calculates sum(price * quantity) + shipping - discount', () => {
    expect(calculateOrderPricing([item(599, 2), item(349, 3)], 100)).toEqual({
      currency: 'INR',
      subtotal: 2245,
      shippingFee: 0,
      discount: 100,
      grandTotal: 2145,
    });
  });
  it('does not discount shipping or allow a negative payable', () => {
    expect(calculateOrderPricing([item(100)], 1000)).toMatchObject({
      discount: 100,
      grandTotal: 40,
    });
  });
  it.each([-1, 1.5, NaN, Number.MAX_SAFE_INTEGER + 1])(
    'rejects invalid discount %s',
    (discount) => {
      expect(() => calculateOrderPricing([item(100)], discount)).toThrow(
        'discount is invalid',
      );
    },
  );
  it.each([
    [349, 1, 349],
    [349, 2, 698],
    [599, 1, 599],
  ])('keeps %s Ã— %s equal to %s rupees', (price, quantity, subtotal) => {
    expect(calculateOrderPricing([item(price, quantity)]).subtotal).toBe(
      subtotal,
    );
  });
  it.each([
    [998, 40],
    [999, 0],
    [1000, 0],
  ])('subtotal %s has shipping %s before discount', (subtotal, shippingFee) => {
    expect(calculateOrderPricing([item(subtotal)], 100)).toMatchObject({
      shippingFee,
      grandTotal: subtotal + shippingFee - 100,
    });
  });
  it('rejects overflowing line and aggregate totals', () => {
    expect(() => lineSubtotal(Number.MAX_SAFE_INTEGER, 2)).toThrow(
      'Line total',
    );
    expect(() =>
      calculateOrderPricing([item(Number.MAX_SAFE_INTEGER), item(1)]),
    ).toThrow('Order total');
    expect(
      calculateOrderPricing([item(Number.MAX_SAFE_INTEGER)]).grandTotal,
    ).toBe(Number.MAX_SAFE_INTEGER);
  });
});
