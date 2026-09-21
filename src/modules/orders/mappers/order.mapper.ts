import { Order, OrderDocument } from '../schemas/order.schema';
import {
  LegacyOrderItem,
  LegacyVariantOrderItem,
  OrderItem,
} from '../interfaces/order.interface';
import {
  calculateOrderPaymentAmounts,
  publicPaymentMethod,
} from '../utils/order-payment.util';

export class OrderMapper {
  static toResponse(order: Order): Record<string, unknown> {
    if ('toObject' in order && typeof order.toObject === 'function') {
      order = (order as OrderDocument).toObject<Order>({ flattenMaps: true });
    }
    const amounts = calculateOrderPaymentAmounts(
      order.pricing?.grandTotal,
      order.payment.method,
    );
    return {
      orderNumber: order.orderNumber,
      status: order.status,
      timeline: order.timeline,
      items: order.items.map((item) => this.itemToResponse(item)),
      pricing: order.pricing,
      ...(order.appliedDiscount
        ? {
            appliedDiscount: {
              discountId: order.appliedDiscount.discountId,
              title: order.appliedDiscount.title,
              discountMode: order.appliedDiscount.discountMode,
              discountType: order.appliedDiscount.discountType,
              value: order.appliedDiscount.value,
            },
          }
        : {}),
      shipping: order.shipping,
      billing: order.billing,
      payment: {
        method: publicPaymentMethod(order.payment.method),
        status: order.payment.status,
        onlineAmount: order.payment.onlineAmount ?? amounts.onlineAmount,
        codAmount: order.payment.codAmount ?? amounts.codAmount,
      },
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
    };
  }

  private static itemToResponse(
    item: OrderItem | LegacyOrderItem | LegacyVariantOrderItem,
  ): Record<string, unknown> {
    if ('variantSnapshot' in item) {
      const snapshot = item.variantSnapshot;
      return {
        variantSnapshot: {
          ...('sku' in snapshot
            ? { sku: snapshot.sku }
            : { variantId: snapshot.variantId.toString() }),
          name: snapshot.name,
          price: snapshot.price,
          attributes:
            snapshot.attributes instanceof Map
              ? Object.fromEntries(snapshot.attributes as Map<string, string>)
              : { ...snapshot.attributes },
          ...(snapshot.imageUrl ? { imageUrl: snapshot.imageUrl } : {}),
        },
        quantity: item.quantity,
        subtotal: item.subtotal,
        customization: item.customization,
      };
    }
    // Preserve historical snapshots; never fabricate a variant from today's catalog.
    return {
      productId: item.productId.toString(),
      variantId: item.variantId?.toString(),
      name: item.name,
      slug: item.slug,
      imageUrl: item.imageUrl,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      subtotal: item.subtotal,
      attributes: item.attributes,
      customization: item.customization,
    };
  }
}
