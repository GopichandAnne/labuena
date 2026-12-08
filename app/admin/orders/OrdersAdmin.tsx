"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PAY_LABELS } from "../../../backend/payments/in-person.ts";
import type { NotificationRow, OrderItemRow, OrderRow } from "../../../backend/db/schema.ts";
import { ID_TYPE_LABELS } from "../../../backend/compliance/handover.ts";
import HandoverForm, { type HandoverInput } from "./HandoverForm";

type Order = OrderRow & { items: OrderItemRow[]; texts: NotificationRow[]; discounts: { id: number; name: string; amountCents: number }[] };

function addressText(order: Order) {
  const address = order.deliveryAddress;
  return address ? [address.line1, address.line2, `${address.city}, ${address.state} ${address.zip}`].filter(Boolean).join(", ") : "";
}

const TEXT_LABELS: Record<NotificationRow["kind"], string> = { placed: "Received", ready: "Ready", cancelled: "Cancelled" };
const CHANNEL_LABELS: Record<NotificationRow["channel"], string> = { sms: "Text", email: "Email" };
const TEXT_STATUS: Record<NotificationRow["status"], string> = { pending: "sending…", sent: "sent ✓", failed: "failed, retrying", opted_out: "not sent: replied STOP" };

function TextStatus({ order }: { order: Order }) {
  if (order.texts.length === 0) {
    return <p className="admin-muted order-texts">{order.smsOptIn || order.customerEmail ? "No messages sent yet" : "No texts or emails (none requested)"}</p>;
  }
  return (
    <p className="order-texts">
      Messages:{" "}
      {order.texts.map((text) => (
        <span key={text.id} className={`order-text is-${text.status}`} title={text.error ?? (text.channel === "sms" ? text.body : text.recipient)}>
          {CHANNEL_LABELS[text.channel]} · {TEXT_LABELS[text.kind]}: {text.status === "failed" && text.attempts >= 3 ? "failed" : TEXT_STATUS[text.status]}
        </span>
      ))}
    </p>
  );
}
type Action = "ready" | "picked_up" | "cancel" | "refunded";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const format = (cents: number) => money.format(cents / 100);
const REFRESH_MS = 30_000;

function when(value: string | null) {
  if (!value) return "";
  return new Date(`${value.replace(" ", "T")}Z`).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit", month: "short", day: "numeric" });
}

function ageHours(value: string) {
  return (Date.now() - new Date(`${value.replace(" ", "T")}Z`).getTime()) / 3_600_000;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, headers: { "content-type": "application/json", ...init?.headers } });
  if (response.status === 401) {
    window.location.assign("/admin/login");
    throw new Error("Your session has ended.");
  }
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? `The server answered ${response.status}.`);
  return body;
}

function PaymentBadge({ order }: { order: Order }) {
  if (order.paymentStatus === "refund_due") return <span className="order-badge is-alert">Refund due</span>;
  if (order.paymentStatus === "refunded") return <span className="order-badge">Refunded</span>;
  if (order.paymentStatus === "paid") return <span className="order-badge is-ok">Paid by card</span>;
  if (order.paymentMethod === "pickup") return <span className="order-badge is-warn">Collect {format(order.totalCents)}{order.fulfillment === "delivery" ? " at door" : ""}{order.payIn ? ` · ${PAY_LABELS[order.payIn].replace(" (debit or credit)", "")}` : ""}</span>;
  return <span className="order-badge">Awaiting card payment</span>;
}

type ActionExtra = { handover?: HandoverInput; reason?: string };

function OrderCard({ order, onAction, busy }: { order: Order; onAction: (order: Order, action: Action, extra?: ActionExtra) => void; busy: boolean }) {
  const [handingOver, setHandingOver] = useState(false);
  const hasVapes = order.items.some((item) => item.regulated === "ends");
  const overdue = order.status === "ready" && order.readyAt && ageHours(order.readyAt) > 72;
  const cancel = () => {
    const reason = window.prompt(`Cancel order ${order.number}? Its items go back on the shelf.${order.paymentStatus === "paid" ? " It was paid by card, so it will be marked for a refund." : ""}\n\nReason (optional):`, "");
    if (reason !== null) onAction(order, "cancel", { reason: reason || undefined });
  };

  return (
    <article className={`order-card is-${order.status}`} aria-labelledby={`order-${order.id}`}>
      <header>
        <h3 id={`order-${order.id}`}>{order.number}</h3>
        <PaymentBadge order={order} />
      </header>
      {order.fulfillment === "delivery" && (
        <p className="order-delivery">
          <span className="order-badge is-delivery">Delivery{order.deliveryDistance != null ? ` · ${(order.deliveryDistance / 100).toFixed(1)} mi` : ""}</span>{" "}
          <a href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(addressText(order))}`} target="_blank" rel="noreferrer">{addressText(order)}</a>
        </p>
      )}
      <p className="order-card__who">
        <b>{order.customerName}</b> · <a href={`tel:${order.customerPhone.replace(/\D/g, "")}`}>{order.customerPhone}</a>
        {order.customerEmail && <> · <a href={`mailto:${order.customerEmail}`}>{order.customerEmail}</a></>}
      </p>
      <p className="admin-muted order-card__time">
        Placed {when(order.createdAt)}
        {order.status === "pending_payment" && order.expiresAt && <> · released {when(order.expiresAt)} if unpaid</>}
        {order.readyAt && order.status === "ready" && <> · ready {when(order.readyAt)}</>}
        {overdue && <b className="order-overdue"> · waiting over 3 days</b>}
        {order.pickedUpAt && <> · {order.fulfillment === "delivery" ? "delivered" : "picked up"} {when(order.pickedUpAt)}</>}
        {order.cancelledAt && <> · cancelled {when(order.cancelledAt)}{order.cancelReason ? ` (${order.cancelReason})` : ""}</>}
      </p>
      <ul className="order-card__items">
        {order.items.map((item) => (
          <li key={item.id}><b>{item.quantity}×</b> {item.name} <code>{item.sku}</code></li>
        ))}
      </ul>
      {order.notes && <p className="order-card__notes">“{order.notes}”</p>}
      {order.discounts.length > 0 && (
        <p className="order-card__discounts">{order.discounts.map((discount) => `${discount.name} −${format(discount.amountCents)}`).join(" · ")}{order.promoCode ? ` (code ${order.promoCode})` : ""}</p>
      )}
      <p className="order-card__total">
        Total {format(order.totalCents)}{" "}
        <small>incl. {format(order.taxCents)} tax{order.deliveryFeeCents ? `, ${format(order.deliveryFeeCents)} delivery` : ""}</small>
      </p>
      {order.transactionId && <p className="admin-muted">Authorize.net transaction {order.transactionId}</p>}
      <TextStatus order={order} />

      {order.handover && (
        <p className="order-card__handover">
          ID checked by {order.handover.checkedBy} ({ID_TYPE_LABELS[order.handover.idType]})
          {order.handover.signerName && <> · signed by {order.handover.signerName}</>}
          {order.handover.signatureKey && <> · <a href={`/api/admin/orders/${order.id}/signature`} target="_blank" rel="noreferrer">view signature</a></>}
        </p>
      )}
      {(order.status === "placed" || order.status === "ready") && (
        <p className="order-card__label">
          <a href={`/admin/orders/${order.id}/label`} target="_blank" rel="noreferrer">Print bag label</a>
          {hasVapes && " · vape order: label with the PACT Act statement"}
        </p>
      )}

      {handingOver ? (
        <HandoverForm
          customerName={order.customerName}
          totalLabel={format(order.totalCents)}
          unpaid={order.paymentStatus === "unpaid"}
          payIn={order.payIn}
          payTo={order.payTo}
          orderNumber={order.number}
          delivery={order.fulfillment === "delivery"}
          needsSignature={order.fulfillment === "delivery" || hasVapes}
          minimumAge={21}
          birthDate={order.customerBirthDate}
          busy={busy}
          onBack={() => setHandingOver(false)}
          onConfirm={(handover) => onAction(order, "picked_up", { handover })}
        />
      ) : (
        <div className="admin-actions">
          {order.status === "placed" && (
            <button className="admin-button admin-button--primary" type="button" disabled={busy} onClick={() => onAction(order, "ready")}>
              {order.fulfillment === "delivery" ? "Out for delivery" : "Mark ready"}
            </button>
          )}
          {(order.status === "placed" || order.status === "ready") && (
            <button className="admin-button" type="button" disabled={busy} onClick={() => setHandingOver(true)}>
              {order.fulfillment === "delivery" ? "Delivered…" : "Hand over…"}
            </button>
          )}
          {(order.status === "placed" || order.status === "ready" || order.status === "pending_payment") && <button className="admin-button admin-button--quiet" type="button" disabled={busy} onClick={cancel}>Cancel order</button>}
          {order.paymentStatus === "refund_due" && (
            <button className="admin-button" type="button" disabled={busy} onClick={() => window.confirm(`Mark ${order.number} as refunded? Refund transaction ${order.transactionId ?? ""} in Authorize.net first.`) && onAction(order, "refunded")}>
              Mark refunded
            </button>
          )}
        </div>
      )}
    </article>
  );
}

export default function OrdersAdmin() {
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<number | null>(null);
  const [showClosed, setShowClosed] = useState(false);
  const [reportMonth, setReportMonth] = useState(() => {
    const last = new Date();
    last.setUTCDate(1);
    last.setUTCMonth(last.getUTCMonth() - 1);
    return last.toISOString().slice(0, 7);
  });
  const knownIds = useRef<Set<number> | null>(null);
  const [newIds, setNewIds] = useState<Set<number>>(new Set());

  const refresh = useCallback(async () => {
    try {
      const { orders: next } = await api<{ orders: Order[] }>("/api/admin/orders");
      // Highlight orders that arrived since the page was opened.
      if (knownIds.current) {
        const arrived = next.filter((order) => !knownIds.current!.has(order.id)).map((order) => order.id);
        if (arrived.length) setNewIds((current) => new Set([...current, ...arrived]));
      }
      knownIds.current = new Set(next.map((order) => order.id));
      setOrders(next);
      setError("");
    } catch (problem) {
      setError((problem as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const interval = window.setInterval(refresh, REFRESH_MS);
    return () => window.clearInterval(interval);
  }, [refresh]);

  useEffect(() => {
    const waiting = orders?.filter((order) => order.status === "placed").length ?? 0;
    document.title = waiting ? `(${waiting}) Orders | Shop admin` : "Orders | Shop admin";
  }, [orders]);

  async function act(order: Order, action: Action, extra: ActionExtra = {}) {
    setBusy(order.id);
    try {
      await api(`/api/admin/orders/${order.id}`, { method: "POST", body: JSON.stringify({ action, ...extra }) });
      await refresh();
    } catch (problem) {
      setError((problem as Error).message);
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  if (!orders) return <p className="admin-muted">{error || "Loading orders…"}</p>;

  const groups: { title: string; hint: string; list: Order[] }[] = [
    { title: "New", hint: "Pick these items and mark them ready.", list: orders.filter((order) => order.status === "placed") },
    { title: "Ready for pickup / out for delivery", hint: "Check photo ID before handing over, at the counter or at the door.", list: orders.filter((order) => order.status === "ready") },
    { title: "Awaiting card payment", hint: "Released automatically if not paid in 30 minutes.", list: orders.filter((order) => order.status === "pending_payment") },
  ];
  const refundsDue = orders.filter((order) => order.paymentStatus === "refund_due");
  const closed = orders.filter((order) => order.status === "picked_up" || order.status === "cancelled");

  return (
    <div className="admin-body">
      {error && <p className="admin-alert admin-alert--error" role="alert">{error}</p>}
      {refundsDue.length > 0 && (
        <p className="admin-alert admin-alert--error">
          {refundsDue.length} cancelled {refundsDue.length === 1 ? "order was" : "orders were"} paid by card and need a refund in Authorize.net: {refundsDue.map((order) => order.number).join(", ")}.
        </p>
      )}
      {groups.map((group) => (
        <section key={group.title} className="admin-card" aria-label={group.title}>
          <h2>{group.title} <span className="order-count">{group.list.length}</span></h2>
          <p className="admin-muted">{group.hint}</p>
          {group.list.length === 0 ? (
            <p className="admin-muted order-none">Nothing here.</p>
          ) : (
            <div className="order-grid">
              {group.list.map((order) => (
                <div key={order.id} className={newIds.has(order.id) ? "order-new" : undefined}>
                  <OrderCard order={order} onAction={act} busy={busy === order.id} />
                </div>
              ))}
            </div>
          )}
        </section>
      ))}
      <section className="admin-card" aria-label="Closed orders">
        <h2>Closed <span className="order-count">{closed.length}</span></h2>
        <div className="admin-actions">
          <button className="admin-button" type="button" onClick={() => setShowClosed(!showClosed)}>{showClosed ? "Hide" : "Show"} recent picked up and cancelled orders</button>
          <label className="admin-field admin-field--inline order-report">
            Vape delivery-sales report
            <input type="month" value={reportMonth} onChange={(event) => setReportMonth(event.target.value)} />
          </label>
          <a className="admin-button" href={`/api/admin/reports/delivery-sales?month=${reportMonth}`}>Download CSV</a>
        </div>
        <p className="admin-muted">For the Texas Comptroller monthly report (due by the 10th): every completed online order with vapes, by city and ZIP. Keep these records 4+ years.</p>
        {showClosed && (
          <div className="order-grid order-grid--closed">
            {closed.map((order) => <OrderCard key={order.id} order={order} onAction={act} busy={busy === order.id} />)}
          </div>
        )}
      </section>
    </div>
  );
}
