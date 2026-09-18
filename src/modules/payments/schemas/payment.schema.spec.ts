import { model, Types } from 'mongoose';
import { GlobalValidationPipe } from '../../../common/pipes/global-validation.pipe';
import { CreateOrderDto } from '../../orders/dto/create-order.dto';
import { PaymentMethod } from '../../orders/enums/order-status.enum';
import { Payment, PaymentSchema } from './payment.schema';
import { WebhookEvent, WebhookEventSchema } from './webhook-event.schema';

const PaymentModel = model<Payment>('PaymentFoundationTest', PaymentSchema);
const EventModel = model<WebhookEvent>(
  'PaymentEventFoundationTest',
  WebhookEventSchema,
);
const attempt = () => ({
  orderId: new Types.ObjectId(),
  orderNumber: 'ORD-20260918-A1B2C3D4E5F6',
  merchantOrderId: 'ORD-20260918-A1B2C3D4E5F6-1',
  attempt: 1,
  amount: 63900,
});

describe('Payment foundation schemas', () => {
  it('validates a paise attempt without touching an Order or allocating another ID', async () => {
    const payment = new PaymentModel(attempt());
    await expect(payment.validate()).resolves.toBeUndefined();
    expect(payment.amount).toBe(63900);
    expect(payment.state).toBe('CREATED');
    expect(payment.currency).toBe('INR');
    expect(payment.phonepeOrderId).toBeUndefined();
  });
  it.each([
    { amount: 99 },
    { amount: 100.5 },
    { amount: Number.MAX_SAFE_INTEGER + 1 },
    { attempt: 0 },
    { attempt: 1.5 },
    { state: 'PAID' },
    { currency: 'USD' },
    { currency: null },
    { merchantOrderId: 'invalid/id' },
    { merchantOrderId: 'A'.repeat(64) },
    { orderNumber: 'unscoped' },
  ])('rejects invalid attempt data %j', async (override) => {
    await expect(
      new PaymentModel({ ...attempt(), ...override }).validate(),
    ).rejects.toThrow();
  });
  it('protects bearer/provider fields and declares unique identities without audit TTL', () => {
    expect(PaymentSchema.path('tokenUrl').options.select).toBe(false);
    expect(PaymentSchema.path('lastProviderSnapshot').options.select).toBe(
      false,
    );
    for (const field of [
      'orderId',
      'orderNumber',
      'merchantOrderId',
      'attempt',
      'amount',
      'currency',
    ]) {
      expect(PaymentSchema.path(field).options.immutable).toBe(true);
    }
    expect(PaymentSchema.indexes()).toEqual(
      expect.arrayContaining([
        [
          { merchantOrderId: 1 },
          expect.objectContaining({
            unique: true,
            name: 'payment_merchant_order_id_unique',
          }),
        ],
        [
          { orderId: 1, attempt: 1 },
          expect.objectContaining({
            unique: true,
            name: 'payment_order_attempt_unique',
          }),
        ],
      ]),
    );
    expect(
      [...PaymentSchema.indexes(), ...WebhookEventSchema.indexes()].some(
        ([, options]) => options.expireAfterSeconds !== undefined,
      ),
    ).toBe(false);
  });
  it('retains unknown webhook payload fields for later verified processing', async () => {
    const event = new EventModel({
      dedupeKey: 'test-key',
      event: 'checkout.order.completed',
      payload: { newProviderField: { nested: true } },
      signatureMode: 'sha',
      receivedAt: new Date(),
    });
    await expect(event.validate()).resolves.toBeUndefined();
    expect(event.processed).toBe(false);
    expect(event.payload).toEqual({ newProviderField: { nested: true } });
    expect(WebhookEventSchema.path('payload').options.select).toBe(false);
    expect(WebhookEventSchema.indexes()).toContainEqual([
      { dedupeKey: 1 },
      expect.objectContaining({
        unique: true,
        name: 'payment_webhook_dedupe_unique',
      }),
    ]);
  });
  it.each(Object.values(PaymentMethod))(
    'preserves SKU checkout validation for %s',
    async (paymentMethod) => {
      const body = {
        customer: { name: 'Guest', phone: '+919876543210' },
        shipping: {
          fullName: 'Guest',
          phone: '+919876543210',
          addressLine1: 'Street',
          city: 'Delhi',
          state: 'Delhi',
          postalCode: '110001',
          country: 'IN',
        },
        items: [{ variantSku: 'GIFT-1', quantity: 1 }],
        paymentMethod,
      };
      await expect(
        new GlobalValidationPipe().transform(body, {
          type: 'body',
          metatype: CreateOrderDto,
        }),
      ).resolves.toMatchObject({ paymentMethod, items: body.items });
    },
  );
});
