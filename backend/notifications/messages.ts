import type { NotificationKind } from "../db/schema.ts";
import { payInText, type PayInPerson } from "../payments/in-person.ts";

export type MessageOrder = {
  number: string;
  token: string;
  status: string;
  paymentMethod: "card" | "pickup";
  payIn?: PayInPerson | null;
  payTo?: string | null;
  paymentStatus: string;
  totalCents: number;
  fulfillment: "pickup" | "delivery";
};

export type ShopInfo = { name: string; /** Short name for texts: no "vape" wording. */ smsName: string; address: string; phone: string; siteUrl: string | null };

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/**
 * Order texts. They are transactional, name the shop, and never mention
 * products: carriers filter tobacco and vape content in SMS. Kept short (one
 * or two SMS segments) and always include how to opt out.
 */
export function orderMessage(kind: NotificationKind, order: MessageOrder, shop: ShopInfo): string {
  const link = shop.siteUrl ? ` ${shop.siteUrl.replace(/\/$/, "")}/orders/${order.token}` : "";
  switch (kind) {
    case "placed":
      return `${shop.smsName}: we got order ${order.number}. We'll text you when it's ${order.fulfillment === "delivery" ? "on the way" : "ready for pickup"}.${link} Reply STOP to opt out.`;
    case "ready": {
      if (order.fulfillment === "delivery") {
        const pay = order.paymentStatus === "paid" ? "" : ` Total ${money(order.totalCents)}, pay at the door: ${payInText(order.payIn ?? null, order.payTo ?? null)}.`;
        return `${shop.smsName}: order ${order.number} is on the way. Have a photo ID showing you're 21+ ready; we can only hand it to the person named on the order.${pay} Reply STOP to opt out.`;
      }
      const pay = order.paymentStatus === "paid" ? "" : ` Total ${money(order.totalCents)}, pay at pickup: ${payInText(order.payIn ?? null, order.payTo ?? null)}.`;
      return `${shop.smsName}: order ${order.number} is ready for pickup at ${shop.address}. Bring a photo ID showing you're 21+.${pay} Reply STOP to opt out.`;
    }
    case "cancelled": {
      const refund = order.paymentStatus === "refund_due" || order.paymentStatus === "refunded" ? " Your payment will be refunded." : "";
      return `${shop.smsName}: order ${order.number} was cancelled.${refund} Questions? Call ${shop.phone}. Reply STOP to opt out.`;
    }
  }
}
