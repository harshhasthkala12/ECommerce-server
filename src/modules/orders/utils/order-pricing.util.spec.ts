import { OrderItem } from '../interfaces/order.interface';
import {
  calculateOrderPricing,
  lineSubtotal,
  variantPriceToPaise,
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
describe('Order pricing: catalog rupees, Order paise', () => {
  it.each([
    [599, 59900],
    [10.25, 1025],
    [0, 0],
    [0.01, 1],
  ])('converts %s rupees exactly once', (rupees, paise) => {
    expect(variantPriceToPaise(rupees)).toBe(paise);
  });
  it.each([-0.001, 1.001, NaN, Infinity, Number.MAX_SAFE_INTEGER])(
    'rejects unsupported source price %s',
    (price) => {
      expect(() => variantPriceToPaise(price)).toThrow();
    },
  );
  it('calculates sum(price * quantity) + shipping - discount', () => {
    expect(
      calculateOrderPricing([item(59900, 2), item(1025, 3)], 5000, 1000),
    ).toEqual({
      currency: 'INR',
      subtotal: 122875,
      shippingFee: 5000,
      discount: 1000,
      grandTotal: 126875,
    });
  });
  it('does not discount shipping or allow a negative payable', () => {
    expect(calculateOrderPricing([item(100)], 500, 1000)).toMatchObject({
      discount: 100,
      grandTotal: 500,
    });
  });
  it.each([
    [-1, 0],
    [0, -1],
    [1.5, 0],
    [0, NaN],
    [Number.MAX_SAFE_INTEGER + 1, 0],
  ])('rejects invalid adjustments %s %s', (shipping, discount) => {
    expect(() =>
      calculateOrderPricing([item(100)], shipping, discount),
    ).toThrow('configuration is invalid');
  });
  it('rejects overflowing line, aggregate, and shipping totals', () => {
    expect(() => lineSubtotal(Number.MAX_SAFE_INTEGER, 2)).toThrow(
      'Line total',
    );
    expect(() =>
      calculateOrderPricing([item(Number.MAX_SAFE_INTEGER), item(1)], 0, 0),
    ).toThrow('Order total');
    expect(() =>
      calculateOrderPricing([item(Number.MAX_SAFE_INTEGER)], 1, 0),
    ).toThrow('Order total');
  });
});
