import type { DeliveryAddress, NotificationKind } from "../db/schema.ts";
import { payInText, type PayInPerson } from "../payments/in-person.ts";
import type { EmailMessage } from "./email.ts";
import { TEXAS_ECIG_NOTICE } from "../compliance/rules.ts";
import type { ShopInfo } from "./messages.ts";

export type ReceiptOrder = {
  number: string;
  token: string;
  customerName: string;
  paymentMethod: "card" | "pickup";
  payIn?: PayInPerson | null;
  payTo?: string | null;
  paymentStatus: string;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  transactionId: string | null;
  createdAt: string;
  fulfillment: "pickup" | "delivery";
  deliveryAddress: DeliveryAddress | null;
  deliveryFeeCents: number;
  items: { name: string; quantity: number; unitPriceCents: number; regulated?: string }[];
  discounts: { name: string; amountCents: number }[];
};

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

function formatDate(value: string): string {
  const date = new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  return date.toLocaleString("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" });
}

/**
 * Order emails: an itemized receipt when the order is placed, and a notice if
 * the shop cancels it. Plain, table-based HTML that renders in every mail
 * client, plus a text version. Everything from the customer or the catalog is
 * escaped.
 */
export function orderEmail(kind: Exclude<NotificationKind, "ready">, order: ReceiptOrder, shop: ShopInfo): EmailMessage {
  const link = shop.siteUrl ? `${shop.siteUrl.replace(/\/$/, "")}/orders/${order.token}` : null;
  const paid = order.paymentStatus === "paid";
  const firstName = order.customerName.split(" ")[0];

  if (kind === "cancelled") {
    const refund = order.paymentStatus === "refund_due" || order.paymentStatus === "refunded"
      ? ` Your card payment of ${money(order.totalCents)} will be refunded; it usually shows on your statement within 5–10 business days.`
      : "";
    const text = `Hi ${firstName},\n\nYour order ${order.number} at ${shop.name} was cancelled.${refund}\n\nQuestions? Call us at ${shop.phone}.\n\n${shop.name}\n${shop.address}`;
    return {
      subject: `Order ${order.number} was cancelled`,
      text,
      html: layout(shop, `<p>Hi ${escapeHtml(firstName)},</p><p>Your order <b>${escapeHtml(order.number)}</b> was cancelled.${escapeHtml(refund)}</p><p>Questions? Call us at <a href="tel:${escapeHtml(shop.phone.replace(/\D/g, ""))}">${escapeHtml(shop.phone)}</a>.</p>`),
    };
  }

  const delivery = order.fulfillment === "delivery";
  const status = paid
    ? `Paid ${money(order.totalCents)} by card${order.transactionId ? ` (transaction ${order.transactionId})` : ""}.`
    : `Pay ${money(order.totalCents)} ${delivery ? "on delivery" : "at pickup"}: ${payInText(order.payIn ?? null, order.payTo ?? null)}${order.payTo ? ` (put ${order.number} in the note)` : ""}.`;
  const where = delivery && order.deliveryAddress
    ? `We'll deliver to ${[order.deliveryAddress.line1, order.deliveryAddress.line2, `${order.deliveryAddress.city}, ${order.deliveryAddress.state} ${order.deliveryAddress.zip}`].filter(Boolean).join(", ")}. Have a valid photo ID showing you're 21 or older ready; we can only hand the order to the person named on it.`
    : `Pick up at ${shop.address}. Bring a valid photo ID showing you're 21 or older; the name must match the order.`;
  const lines = order.items.map((item) => ({ label: `${item.quantity} × ${item.name}`, amount: money(item.unitPriceCents * item.quantity) }));
  const totals = [
    { label: "Subtotal", amount: money(order.subtotalCents) },
    ...order.discounts.map((discount) => ({ label: discount.name, amount: `-${money(discount.amountCents)}` })),
    ...(delivery ? [{ label: "Delivery", amount: order.deliveryFeeCents ? money(order.deliveryFeeCents) : "Free" }] : []),
    { label: "Sales tax", amount: money(order.taxCents) },
  ];

  const text = [
    `Hi ${firstName},`,
    "",
    `Thanks for your order! We'll let you know when it's ${delivery ? "on the way" : "ready for pickup"}.`,
    "",
    `Order ${order.number} · ${formatDate(order.createdAt)}`,
    ...lines.map((line) => `${line.label} — ${line.amount}`),
    ...totals.map((line) => `${line.label}: ${line.amount}`),
    `Total: ${money(order.totalCents)}`,
    status,
    "",
    where,
    ...(order.items.some((item) => item.regulated === "ends") ? ["", TEXAS_ECIG_NOTICE] : []),
    ...(link ? ["", `Order status: ${link}`] : []),
    "",
    `Questions? Call ${shop.phone}.`,
    shop.name,
  ].join("\n");

  const row = (label: string, amount: string, bold = false) =>
    `<tr><td style="padding:6px 0;${bold ? "font-weight:bold;" : ""}">${escapeHtml(label)}</td><td style="padding:6px 0;text-align:right;${bold ? "font-weight:bold;" : ""}">${escapeHtml(amount)}</td></tr>`;
  const html = layout(
    shop,
    `<p>Hi ${escapeHtml(firstName)},</p>
<p>Thanks for your order! We'll let you know when it's ${delivery ? "on the way" : "ready for pickup"}.</p>
<p style="color:#555">Order <b style="color:#111">${escapeHtml(order.number)}</b> · ${escapeHtml(formatDate(order.createdAt))}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border-top:1px solid #ddd;border-bottom:1px solid #ddd;margin:12px 0">
${lines.map((line) => row(line.label, line.amount)).join("\n")}
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">
${totals.map((line) => row(line.label, line.amount)).join("\n")}
${row("Total", money(order.totalCents), true)}
</table>
<p style="margin-top:16px"><b>${escapeHtml(status)}</b></p>
<p>${escapeHtml(where)}</p>
${order.items.some((item) => item.regulated === "ends") ? `<p style="font-size:13px;color:#333;border:1px solid #ccc;padding:10px;border-radius:6px">${escapeHtml(TEXAS_ECIG_NOTICE)}</p>` : ""}
${link ? `<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 18px;background:#1a7f2b;color:#fff;text-decoration:none;border-radius:6px">View order status</a></p>` : ""}
<p style="color:#555">Questions? Call <a href="tel:${escapeHtml(shop.phone.replace(/\D/g, ""))}">${escapeHtml(shop.phone)}</a>.</p>`,
  );

  return { subject: paid ? `Receipt for order ${order.number}` : `Order ${order.number} confirmed`, text, html };
}

function layout(shop: ShopInfo, content: string): string {
  return `<!DOCTYPE html><html><body style="margin:0;background:#f4f4f4;font-family:Arial,Helvetica,sans-serif;color:#111">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:8px">
<tr><td style="padding:20px 24px;background:#0b0d0c;color:#fff;border-radius:8px 8px 0 0;font-size:18px;font-weight:bold">${escapeHtml(shop.name)}</td></tr>
<tr><td style="padding:24px;font-size:15px;line-height:1.5">${content}</td></tr>
<tr><td style="padding:16px 24px;color:#777;font-size:12px;border-top:1px solid #eee">${escapeHtml(shop.name)} · ${escapeHtml(shop.address)} · For adults 21+ only.</td></tr>
</table></td></tr></table></body></html>`;
}
