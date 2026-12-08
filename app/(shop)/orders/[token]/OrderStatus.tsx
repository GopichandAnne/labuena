"use client";

import { useEffect, useState } from "react";
import { payInText } from "../../../../backend/payments/in-person.ts";
import type { PublicOrder } from "../../../../backend/orders/public.ts";
import { goToHostedPayment } from "../../hosted-payment";
import { SHOP_ADDRESS, SHOP_PHONE, SHOP_PHONE_HREF } from "../../ShopChrome";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const format = (cents: number) => money.format(cents / 100);

const DELIVERY_HEADLINES: Partial<Record<PublicOrder["status"], { title: string; text: string }>> = {
  placed: { title: "Order received", text: "We’re getting your order ready. This page updates when it’s on the way." },
  ready: { title: "Out for delivery", text: "Your order is on the way. Have your photo ID ready; we can only hand it to the person named on the order." },
  picked_up: { title: "Delivered", text: "Thanks for shopping with us!" },
};

const HEADLINES: Record<PublicOrder["status"], { title: string; text: string }> = {
  pending_payment: { title: "Waiting for payment", text: "Your items are held while you pay. Unpaid orders are released after 30 minutes." },
  placed: { title: "Order received", text: "We’re getting your order ready. This page updates when it’s ready for pickup." },
  ready: { title: "Ready for pickup", text: "Come by the shop with your photo ID. We’ll hold your order for 3 days." },
  picked_up: { title: "Picked up", text: "Thanks for shopping with us!" },
  cancelled: { title: "Order cancelled", text: "" },
};

const STEPS: PublicOrder["status"][] = ["placed", "ready", "picked_up"];

function when(value: string | null) {
  if (!value) return "";
  return new Date(`${value.replace(" ", "T")}Z`).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export default function OrderStatus({ token, initialOrder, returnedFrom, cardPaymentsEnabled }: {
  token: string;
  initialOrder: PublicOrder;
  returnedFrom: "done" | "cancelled" | null;
  cardPaymentsEnabled: boolean;
}) {
  const [order, setOrder] = useState(initialOrder);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const waitingForPayment = order.status === "pending_payment" && returnedFrom === "done";

  // Keep the page current: quickly while a payment is being confirmed, slowly otherwise.
  useEffect(() => {
    if (order.status === "picked_up" || order.status === "cancelled") return;
    if (order.status === "pending_payment" && returnedFrom !== "done") return;
    let checks = 0;
    const interval = window.setInterval(async () => {
      checks++;
      if (waitingForPayment && checks > 40) return window.clearInterval(interval);
      const response = await fetch(`/api/orders/${encodeURIComponent(token)}`, { cache: "no-store" }).catch(() => null);
      if (response?.ok) setOrder(((await response.json()) as { order: PublicOrder }).order);
    }, waitingForPayment ? 3000 : 30000);
    return () => window.clearInterval(interval);
  }, [order.status, returnedFrom, token, waitingForPayment]);

  async function pay() {
    setBusy(true);
    setError("");
    const response = await fetch(`/api/orders/${encodeURIComponent(token)}/pay`, { method: "POST" });
    const body = (await response.json().catch(() => ({}))) as { error?: string; payment?: { formUrl: string; token: string } };
    if (response.ok && body.payment) return goToHostedPayment(body.payment);
    setError(body.error ?? "Payment couldn't be started.");
    setBusy(false);
  }

  async function cancel() {
    if (!window.confirm("Cancel this order? The items go back on the shelf.")) return;
    setBusy(true);
    const response = await fetch(`/api/orders/${encodeURIComponent(token)}/cancel`, { method: "POST" });
    if (!response.ok) setError(((await response.json().catch(() => ({}))) as { error?: string }).error ?? "The order couldn't be cancelled.");
    const refreshed = await fetch(`/api/orders/${encodeURIComponent(token)}`, { cache: "no-store" });
    if (refreshed.ok) setOrder(((await refreshed.json()) as { order: PublicOrder }).order);
    setBusy(false);
  }

  const isDelivery = order.fulfillment === "delivery";
  const headline = (isDelivery && DELIVERY_HEADLINES[order.status]) || HEADLINES[order.status];
  const stepIndex = STEPS.indexOf(order.status);
  const paymentText =
    order.paymentStatus === "paid" ? "Paid by card" :
    order.paymentStatus === "refund_due" ? "Paid; a refund is being arranged" :
    order.paymentStatus === "refunded" ? "Refunded" :
    order.paymentMethod === "pickup" ? `${isDelivery ? "Pay on delivery" : "Pay at pickup"}: ${payInText(order.payIn, order.payTo)}${order.payTo ? ` (put ${order.number} in the note)` : ""}` : "Not paid yet";

  return (
    <>
      <p className="section-label">Order {order.number}</p>
      <h1 id="order-title">{waitingForPayment ? "Confirming your payment…" : headline.title}</h1>
      <p className="order-lede" aria-live="polite">
        {waitingForPayment
          ? "This usually takes a few seconds. You can keep this page open."
          : order.status === "cancelled"
            ? `${order.cancelReason ?? "This order was cancelled."}${order.paymentStatus === "refund_due" ? " Your payment will be refunded." : ""}`
            : headline.text}
      </p>

      {order.status === "pending_payment" && !waitingForPayment && (
        <div className="order-actions">
          {returnedFrom === "cancelled" && <p className="checkout-muted">Payment was cancelled. You can try again, or cancel the order.</p>}
          {cardPaymentsEnabled && <button className="button button--primary" type="button" onClick={pay} disabled={busy}>Pay {format(order.totalCents)}</button>}
          <button className="button button--glass" type="button" onClick={cancel} disabled={busy}>Cancel order</button>
        </div>
      )}
      {error && <p className="checkout-error" role="alert">{error}</p>}

      {stepIndex >= 0 && (
        <ol className="order-steps" aria-label="Order progress">
          {(isDelivery ? ["Received", "Out for delivery", "Delivered"] : ["Received", "Ready for pickup", "Picked up"]).map((label, index) => (
            <li key={label} className={index <= stepIndex ? "is-done" : ""} aria-current={index === stepIndex ? "step" : undefined}>{label}</li>
          ))}
        </ol>
      )}

      <div className="checkout-grid">
        <section className="checkout-summary" aria-labelledby="items-title">
          <h2 id="items-title">Items</h2>
          <ul className="checkout-lines order-lines">
            {order.items.map((item) => (
              <li key={item.sku}>
                <div><p>{item.name}</p><span>{item.quantity} × {format(item.unitPriceCents)}</span></div>
                <strong>{format(item.unitPriceCents * item.quantity)}</strong>
              </li>
            ))}
          </ul>
          <dl className="checkout-totals">
            <div><dt>Subtotal</dt><dd>{format(order.subtotalCents)}</dd></div>
            {order.discounts.map((discount) => (
              <div key={discount.name} className="checkout-discount"><dt>{discount.name}</dt><dd>−{format(discount.amountCents)}</dd></div>
            ))}
            {isDelivery && <div><dt>Delivery</dt><dd>{order.deliveryFeeCents ? format(order.deliveryFeeCents) : "Free"}</dd></div>}
            <div><dt>Sales tax</dt><dd>{format(order.taxCents)}</dd></div>
            <div className="checkout-total"><dt>Total</dt><dd>{format(order.totalCents)}</dd></div>
          </dl>
          <p className="checkout-muted">{paymentText}</p>
        </section>

        <section className="checkout-form" aria-labelledby="pickup-title">
          <h2 id="pickup-title">{isDelivery ? "Delivery" : "Pickup"}</h2>
          <dl className="order-facts">
            <div><dt>Name</dt><dd>{order.customerName}</dd></div>
            <div><dt>Phone</dt><dd>{order.customerPhone}</dd></div>
            <div><dt>Placed</dt><dd>{when(order.createdAt)}</dd></div>
            <div>
              <dt>{isDelivery ? "To" : "Where"}</dt>
              <dd>
                {isDelivery && order.deliveryAddress
                  ? [order.deliveryAddress.line1, order.deliveryAddress.line2, `${order.deliveryAddress.city}, ${order.deliveryAddress.state} ${order.deliveryAddress.zip}`].filter(Boolean).join(", ")
                  : SHOP_ADDRESS}
              </dd>
            </div>
          </dl>
          <p className="order-id-note">
            {isDelivery
              ? "Have a valid government-issued photo ID showing you’re 21 or older ready. We can only hand the order to the person named on it."
              : "Bring a valid government-issued photo ID showing you’re 21 or older. The name must match the order."}
          </p>
          <p className="checkout-muted">Questions? Call <a className="checkout-link" href={SHOP_PHONE_HREF}>{SHOP_PHONE}</a> and give your order number. Bookmark this page to check on your order.</p>
        </section>
      </div>
    </>
  );
}
