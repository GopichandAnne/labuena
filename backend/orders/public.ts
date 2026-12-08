import { env } from "cloudflare:workers";
import type { OrderWithItems } from "./store.ts";

/** What the customer's order page may see. Contact details are partly masked. */
export function publicOrder(order: OrderWithItems) {
  return {
    number: order.number,
    status: order.status,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    payIn: order.payIn,
    payTo: order.payTo,
    customerName: order.customerName,
    customerPhone: order.customerPhone.replace(/\d{3}-/, "***-"),
    items: order.items.map(({ sku, name, unitPriceCents, quantity }) => ({ sku, name, unitPriceCents, quantity })),
    fulfillment: order.fulfillment,
    deliveryAddress: order.deliveryAddress,
    deliveryFeeCents: order.deliveryFeeCents,
    discounts: order.discounts.map(({ name, amountCents }) => ({ name, amountCents })),
    subtotalCents: order.subtotalCents,
    taxCents: order.taxCents,
    totalCents: order.totalCents,
    createdAt: order.createdAt,
    expiresAt: order.expiresAt,
    readyAt: order.readyAt,
    pickedUpAt: order.pickedUpAt,
    cancelledAt: order.cancelledAt,
    cancelReason: order.cancelReason,
  };
}

export type PublicOrder = ReturnType<typeof publicOrder>;

/** Rate limit on placing orders, keyed by client IP. Allows the request if the binding isn't configured. */
export async function allowOrderAttempt(request: Request, scope: "order" | "address" = "order"): Promise<boolean> {
  const limiter = (env as { ORDER_LIMITER?: RateLimit }).ORDER_LIMITER;
  if (!limiter) return true;
  return (await limiter.limit({ key: `${scope}:${request.headers.get("cf-connecting-ip") ?? "local"}` })).success;
}
