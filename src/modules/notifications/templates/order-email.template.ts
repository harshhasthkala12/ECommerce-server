import type {
  LegacyOrderItem,
  LegacyVariantOrderItem,
  OrderItem,
} from '../../orders/interfaces/order.interface';
import {
  LEGACY_PHONEPE_PAYMENT_METHOD,
  PaymentMethod,
} from '../../orders/enums/order-status.enum';
import type { Order } from '../../orders/schemas/order.schema';
import type { NormalizedOrderCustomer } from '../interfaces/mail.interface';

export const CUSTOMER_EMAIL_SUBJECT =
  'Thank you for shopping with Harsh Hasthkala!';
export const ADMIN_EMAIL_SUBJECT = 'New Order Received - Harsh Hasthkala';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const money = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#039;',
};

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) => HTML_ESCAPE_MAP[character] ?? character,
  );
}

function normalizeEmail(raw?: string): string | null {
  const trimmed = raw?.trim();
  if (!trimmed || !EMAIL_PATTERN.test(trimmed)) return null;
  return trimmed;
}

export function normalizeOrderCustomer(order: Order): NormalizedOrderCustomer {
  const name =
    order.customer?.customerName?.trim() ||
    order.shipping?.fullName?.trim() ||
    'Customer';
  const email =
    normalizeEmail(order.customer?.guestEmail) ??
    normalizeEmail(order.shipping?.email) ??
    normalizeEmail(order.billing?.email);
  const phone =
    order.customer?.guestPhone?.trim() || order.shipping?.phone?.trim() || '';
  return { name, email, phone };
}

function paymentMethodLabel(
  method: PaymentMethod | typeof LEGACY_PHONEPE_PAYMENT_METHOD,
): string {
  switch (method) {
    case PaymentMethod.COD:
      return 'Cash on Delivery';
    case PaymentMethod.PARTIAL_COD:
      return 'Partial COD';
    case PaymentMethod.UPI:
      return 'UPI';
    case LEGACY_PHONEPE_PAYMENT_METHOD:
      return 'UPI Payment';
    default:
      return 'Unknown';
  }
}

interface NormalizedLineItem {
  name: string;
  sku: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
}

function normalizeItem(
  item: OrderItem | LegacyOrderItem | LegacyVariantOrderItem,
): NormalizedLineItem {
  if ('variantSnapshot' in item) {
    const sku =
      'sku' in item.variantSnapshot
        ? item.variantSnapshot.sku
        : item.variantSnapshot.variantId.toString();
    return {
      name: item.variantSnapshot.name,
      sku,
      quantity: item.quantity,
      unitPrice: item.variantSnapshot.price,
      subtotal: item.subtotal,
    };
  }
  return {
    name: item.name,
    sku: item.variantId?.toString() ?? item.productId.toString(),
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    subtotal: item.subtotal,
  };
}

function renderHtmlLineItems(order: Order): string {
  return order.items
    .map((rawItem) => {
      const item = normalizeItem(rawItem);
      const name = escapeHtml(item.name);
      const sku = escapeHtml(item.sku);
      return `
        <tr>
          <td style="padding:16px 0;border-bottom:1px solid #eadede;vertical-align:top;">
            <div style="font-family:Georgia,'Times New Roman',serif;font-size:16px;line-height:22px;color:#271a1a;font-weight:bold;">${name}</div>
            <div style="font-family:Arial,sans-serif;font-size:12px;line-height:18px;color:#786868;margin-top:3px;">SKU: ${sku}</div>
            <div style="font-family:Arial,sans-serif;font-size:13px;line-height:20px;color:#514444;margin-top:7px;">Quantity: ${item.quantity} &nbsp;&middot;&nbsp; Unit price: ${money.format(item.unitPrice)}</div>
          </td>
          <td style="padding:16px 0 16px 12px;border-bottom:1px solid #eadede;vertical-align:top;text-align:right;white-space:nowrap;font-family:Arial,sans-serif;font-size:15px;line-height:22px;color:#271a1a;font-weight:bold;">${money.format(item.subtotal)}</td>
        </tr>`;
    })
    .join('');
}

function renderPricingRow(
  label: string,
  value: string,
  emphasis = false,
): string {
  const border = emphasis ? 'border-top:2px solid #bd1818;' : '';
  const size = emphasis ? '18px' : '14px';
  const weight = emphasis ? 'bold' : 'normal';
  return `
    <tr>
      <td style="${border}padding:${emphasis ? '16px' : '7px'} 0;font-family:Arial,sans-serif;font-size:${size};line-height:22px;color:#514444;font-weight:${weight};">${label}</td>
      <td style="${border}padding:${emphasis ? '16px' : '7px'} 0;font-family:Arial,sans-serif;font-size:${size};line-height:22px;color:${emphasis ? '#bd1818' : '#271a1a'};font-weight:${weight};text-align:right;white-space:nowrap;">${value}</td>
    </tr>`;
}

export function createCustomerOrderEmailHtml(
  order: Order,
  customer: NormalizedOrderCustomer,
  siteUrl: string,
): string {
  const customerName = escapeHtml(customer.name);
  const phone = escapeHtml(customer.phone);
  const orderNumber = escapeHtml(order.orderNumber);
  const payment = escapeHtml(paymentMethodLabel(order.payment.method));
  const cleanSite = siteUrl.replace(/\/+$/, '');
  const contactUrl = `${cleanSite}/contact`;
  const accountUrl = `${cleanSite}/auth`;
  const privacyUrl = `${cleanSite}/policies/privacy`;

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta name="x-apple-disable-message-reformatting">
    <title>${CUSTOMER_EMAIL_SUBJECT}</title>
    <style>
      @media only screen and (max-width:620px) {
        .email-shell { width:100% !important; }
        .email-pad { padding-left:20px !important; padding-right:20px !important; }
        .hero-title { font-size:30px !important; line-height:36px !important; }
        .detail-cell { display:block !important; width:100% !important; padding:0 0 12px !important; }
        .link-cell { display:block !important; width:100% !important; padding:5px 0 !important; text-align:left !important; }
      }
    </style>
  </head>
  <body style="margin:0;padding:0;background:#f5efeb;color:#271a1a;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">Your Harsh Hasthkala order is confirmed.</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background:#f5efeb;">
      <tr>
        <td align="center" style="padding:24px 12px;">
          <table role="presentation" class="email-shell" width="600" cellspacing="0" cellpadding="0" border="0" style="width:600px;max-width:600px;background:#ffffff;border-radius:18px;overflow:hidden;box-shadow:0 8px 30px rgba(75,29,29,.08);">
            <tr>
              <td align="center" style="background:#bd1818;padding:24px 20px;font-family:Georgia,'Times New Roman',serif;font-size:25px;line-height:31px;color:#ffffff;font-weight:bold;letter-spacing:.3px;">Harsh Hasthkala</td>
            </tr>
            <tr>
              <td class="email-pad" align="center" style="padding:46px 42px 40px;background:#fff8f4;">
                <div style="font-family:Arial,sans-serif;font-size:12px;line-height:18px;color:#bd1818;font-weight:bold;letter-spacing:1.8px;text-transform:uppercase;">Order confirmed</div>
                <h1 class="hero-title" style="margin:12px 0 0;font-family:Georgia,'Times New Roman',serif;font-size:38px;line-height:45px;color:#271a1a;font-weight:normal;">Thank You for Your Order ❤️</h1>
                <p style="margin:16px auto 0;max-width:440px;font-family:Arial,sans-serif;font-size:15px;line-height:24px;color:#675757;">We are delighted to create something special for you. Here are the details confirmed with your order.</p>
              </td>
            </tr>
            <tr>
              <td class="email-pad" style="padding:36px 42px 10px;">
                <h2 style="margin:0 0 20px;font-family:Georgia,'Times New Roman',serif;font-size:24px;line-height:30px;color:#271a1a;">Order Summary</h2>
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;">
                  <tr>
                    <td class="detail-cell" width="50%" style="width:50%;padding:0 12px 18px 0;vertical-align:top;">
                      <div style="font-family:Arial,sans-serif;font-size:11px;line-height:16px;color:#8b7777;text-transform:uppercase;letter-spacing:1px;">Order Number</div>
                      <div style="margin-top:4px;font-family:Arial,sans-serif;font-size:15px;line-height:22px;color:#271a1a;font-weight:bold;">${orderNumber}</div>
                    </td>
                    <td class="detail-cell" width="50%" style="width:50%;padding:0 0 18px 12px;vertical-align:top;">
                      <div style="font-family:Arial,sans-serif;font-size:11px;line-height:16px;color:#8b7777;text-transform:uppercase;letter-spacing:1px;">Customer Name</div>
                      <div style="margin-top:4px;font-family:Arial,sans-serif;font-size:15px;line-height:22px;color:#271a1a;font-weight:bold;">${customerName}</div>
                    </td>
                  </tr>
                  <tr>
                    <td class="detail-cell" width="50%" style="width:50%;padding:0 12px 18px 0;vertical-align:top;">
                      <div style="font-family:Arial,sans-serif;font-size:11px;line-height:16px;color:#8b7777;text-transform:uppercase;letter-spacing:1px;">Phone</div>
                      <div style="margin-top:4px;font-family:Arial,sans-serif;font-size:15px;line-height:22px;color:#271a1a;font-weight:bold;">${phone}</div>
                    </td>
                    <td class="detail-cell" width="50%" style="width:50%;padding:0 0 18px 12px;vertical-align:top;">
                      <div style="font-family:Arial,sans-serif;font-size:11px;line-height:16px;color:#8b7777;text-transform:uppercase;letter-spacing:1px;">Payment Method</div>
                      <div style="margin-top:4px;font-family:Arial,sans-serif;font-size:15px;line-height:22px;color:#271a1a;font-weight:bold;">${payment}</div>
                    </td>
                  </tr>
                </table>
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-top:1px solid #eadede;">
                  ${renderHtmlLineItems(order)}
                </table>
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin-top:18px;">
                  ${renderPricingRow('Subtotal', money.format(order.pricing.subtotal))}
                  ${renderPricingRow('Shipping', order.pricing.shippingFee === 0 ? 'FREE' : money.format(order.pricing.shippingFee))}
                  ${renderPricingRow('Discount', order.pricing.discount === 0 ? money.format(0) : `−${money.format(order.pricing.discount)}`)}
                  ${renderPricingRow('Grand Total', money.format(order.pricing.grandTotal), true)}
                </table>
              </td>
            </tr>
            <tr>
              <td class="email-pad" style="padding:28px 42px;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background:#bd1818;border-radius:14px;">
                  <tr>
                    <td align="center" style="padding:28px 18px;color:#ffffff;">
                      <div style="font-family:Arial,sans-serif;font-size:11px;line-height:16px;text-transform:uppercase;letter-spacing:1.8px;font-weight:bold;">Trusted Customer Coupon</div>
                      <div style="margin-top:10px;font-family:Georgia,'Times New Roman',serif;font-size:31px;line-height:38px;font-weight:bold;letter-spacing:2px;">TRUSTUS991</div>
                      <p style="margin:10px auto 0;max-width:430px;font-family:Arial,sans-serif;font-size:14px;line-height:22px;color:#fff3f3;">Get up to 20% OFF on your next order exclusively for our trusted customers.</p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td class="email-pad" style="padding:10px 42px 34px;">
                <h2 style="margin:0 0 15px;font-family:Georgia,'Times New Roman',serif;font-size:21px;line-height:28px;color:#271a1a;">Helpful Links</h2>
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;">
                  <tr>
                    <td class="link-cell" width="33.33%" style="width:33.33%;font-family:Arial,sans-serif;font-size:14px;line-height:21px;"><a href="${contactUrl}" style="color:#bd1818;text-decoration:underline;font-weight:bold;">Contact</a></td>
                    <td class="link-cell" width="33.33%" align="center" style="width:33.33%;font-family:Arial,sans-serif;font-size:14px;line-height:21px;"><a href="${accountUrl}" style="color:#bd1818;text-decoration:underline;font-weight:bold;">Create Account</a></td>
                    <td class="link-cell" width="33.33%" align="right" style="width:33.33%;font-family:Arial,sans-serif;font-size:14px;line-height:21px;"><a href="${privacyUrl}" style="color:#bd1818;text-decoration:underline;font-weight:bold;">Privacy</a></td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:26px 24px;background:#2d2020;font-family:Arial,sans-serif;font-size:13px;line-height:21px;color:#f5eaea;">Every Harsh Hasthkala product is crafted with love.</td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export function createAdminOrderEmailText(
  order: Order,
  customer: NormalizedOrderCustomer,
): string {
  const items = order.items
    .map((rawItem, index) => {
      const item = normalizeItem(rawItem);
      return `${index + 1}. ${item.name}
   SKU: ${item.sku}
   Quantity: ${item.quantity}
   Unit Price: ${money.format(item.unitPrice)}
   Subtotal: ${money.format(item.subtotal)}`;
    })
    .join('\n\n');

  return `
NEW ORDER RECEIVED
==============================

ORDER DETAILS
Order Number: ${order.orderNumber}

CUSTOMER DETAILS
Name: ${customer.name}
Email: ${customer.email ?? 'Not provided'}
Phone: ${customer.phone}

ORDERED PRODUCTS
${items}

PAYMENT DETAILS
Payment Method: ${paymentMethodLabel(order.payment.method)}
Payment Status: ${order.payment.status ?? 'Unknown'}

PRICE BREAKDOWN
Subtotal: ${money.format(order.pricing.subtotal)}
Shipping: ${money.format(order.pricing.shippingFee)}
Discount: ${money.format(order.pricing.discount)}

GRAND TOTAL: ${money.format(order.pricing.grandTotal)}

==============================
Please review and process this order.

Harsh Hasthkala
`.trim();
}
