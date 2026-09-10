import { Order } from '../schemas/order.schema';

export class OrderMapper {
  static toResponse(order: Order): Record<string, unknown> {
    return {
      orderNumber: order.orderNumber,
      status: order.status,
      timeline: order.timeline,
      items: order.items.map((item) => ({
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
      })),
      pricing: order.pricing,
      shipping: order.shipping,
      billing: order.billing,
      payment: { method: order.payment.method, status: order.payment.status },
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
    };
  }
}
