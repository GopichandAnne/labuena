import { waitUntil } from "cloudflare:workers";
import { and, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { notifications, orderDiscounts, orderItems, orders, type NotificationChannel, type NotificationKind, type NotificationRow, type OrderRow } from "../db/schema.ts";
import { sqlTimestamp } from "../orders/codes.ts";
import { emailConfig, shopInfo, twilioConfig } from "./config.ts";
import { sendEmail, type EmailConfig, type EmailMessage } from "./email.ts";
import { orderMessage, type ShopInfo } from "./messages.ts";
import { orderEmail } from "./receipts.ts";
import { sendSms, toE164, type TwilioConfig } from "./twilio.ts";

export const MAX_ATTEMPTS = 3;

export type Notifier = { twilio: TwilioConfig | null; email?: EmailConfig | null; shop: ShopInfo; fetcher?: typeof fetch };

export function defaultNotifier(): Notifier {
  return { twilio: twilioConfig(), email: emailConfig(), shop: shopInfo() };
}

/** Is texting set up, so checkout can offer it? */
export function smsAvailable(): boolean {
  return twilioConfig() !== null;
}

type SendOutcome = { ok: true; providerId: string } | { ok: false; optedOut?: boolean; retryable: boolean; error: string };

async function send(notifier: Notifier, notification: NotificationRow): Promise<SendOutcome | null> {
  if (notification.channel === "sms") {
    return notifier.twilio ? sendSms(notifier.twilio, notification.recipient, notification.body, notifier.fetcher) : null;
  }
  return notifier.email ? sendEmail(notifier.email, notification.recipient, JSON.parse(notification.body) as EmailMessage, notifier.fetcher) : null;
}

async function deliver(db: Database, notifier: Notifier, notification: NotificationRow): Promise<NotificationRow["status"]> {
  const result = await send(notifier, notification);
  if (!result) return notification.status;
  const status = result.ok ? "sent" : result.optedOut ? "opted_out" : "failed";
  await db
    .update(notifications)
    .set({
      status,
      // A permanent failure (bad number or address, landline) uses up the retries.
      attempts: !result.ok && !result.retryable ? MAX_ATTEMPTS : sql`${notifications.attempts} + 1`,
      providerId: result.ok ? result.providerId : null,
      error: result.ok ? null : result.error,
      sentAt: result.ok ? sql`CURRENT_TIMESTAMP` : null,
    })
    .where(eq(notifications.id, notification.id));
  return status;
}

/** Whether a message of this kind still makes sense for the order as it is now. */
function stillRelevant(kind: NotificationKind, status: string): boolean {
  if (kind === "placed") return status === "placed" || status === "ready" || status === "picked_up";
  if (kind === "ready") return status === "ready";
  return status === "cancelled";
}

/** Which channels a message goes to: texts if the customer opted in, emails (no "ready" email) if they gave an address. */
function recipients(order: OrderRow, kind: NotificationKind, notifier: Notifier): { channel: NotificationChannel; recipient: string }[] {
  const list: { channel: NotificationChannel; recipient: string }[] = [];
  const phone = toE164(order.customerPhone);
  if (notifier.twilio && order.smsOptIn && phone) list.push({ channel: "sms", recipient: phone });
  if (notifier.email && order.customerEmail && kind !== "ready") list.push({ channel: "email", recipient: order.customerEmail });
  return list;
}

/**
 * Texts and emails the customer about their order. Each kind goes out at most
 * once per channel. Never throws: a messaging problem must not break placing
 * or updating an order.
 */
export async function notifyOrder(db: Database, orderId: number, kind: NotificationKind, notifier: Notifier = defaultNotifier()): Promise<void> {
  try {
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
    if (!order || !stillRelevant(kind, order.status)) return;

    for (const { channel, recipient } of recipients(order, kind, notifier)) {
      // Only tell people about a cancellation on a channel where they were told about the order.
      if (kind === "cancelled") {
        const [told] = await db
          .select({ id: notifications.id })
          .from(notifications)
          .where(and(eq(notifications.orderId, orderId), eq(notifications.kind, "placed"), eq(notifications.channel, channel), eq(notifications.status, "sent")));
        if (!told) continue;
      }

      let body: string;
      if (channel === "sms") {
        body = orderMessage(kind, order, notifier.shop);
      } else {
        const [items, discounts] = await Promise.all([
          db.select().from(orderItems).where(eq(orderItems.orderId, orderId)).orderBy(orderItems.id),
          db.select().from(orderDiscounts).where(eq(orderDiscounts.orderId, orderId)).orderBy(orderDiscounts.id),
        ]);
        body = JSON.stringify(orderEmail(kind as "placed" | "cancelled", { ...order, items, discounts }, notifier.shop));
      }

      const [queued] = await db
        .insert(notifications)
        .values({ orderId, kind, channel, recipient, body })
        .onConflictDoNothing()
        .returning();
      if (queued) await deliver(db, notifier, queued);
    }
  } catch (error) {
    console.error(`Couldn't send ${kind} message for order ${orderId}`, error);
  }
}

/**
 * Runs notifyOrder after the response is sent where the runtime allows it
 * (so customers and staff don't wait for the providers), otherwise right away.
 */
export async function notifyOrderInBackground(db: Database, orderId: number, kind: NotificationKind): Promise<void> {
  const task = notifyOrder(db, orderId, kind);
  if (typeof waitUntil === "function") waitUntil(task);
  else await task;
}

/** Retries messages that failed or never went out, for up to a day. Used by the scheduled job. */
export async function retryNotifications(db: Database, notifier: Notifier = defaultNotifier(), now = new Date()): Promise<number> {
  if (!notifier.twilio && !notifier.email) return 0;
  const due = await db
    .select({ notification: notifications, orderStatus: orders.status })
    .from(notifications)
    .innerJoin(orders, eq(orders.id, notifications.orderId))
    .where(
      and(
        inArray(notifications.status, ["pending", "failed"]),
        lt(notifications.attempts, MAX_ATTEMPTS),
        gte(notifications.createdAt, sqlTimestamp(new Date(now.getTime() - 24 * 3_600_000))),
      ),
    )
    .limit(50);
  let sent = 0;
  for (const { notification, orderStatus } of due) {
    if (!stillRelevant(notification.kind, orderStatus)) {
      await db.update(notifications).set({ status: "failed", attempts: MAX_ATTEMPTS, error: "Skipped: the order has moved on." }).where(eq(notifications.id, notification.id));
      continue;
    }
    if ((await deliver(db, notifier, notification)) === "sent") sent++;
  }
  return sent;
}

export async function listNotifications(db: Database, orderIds: number[]): Promise<NotificationRow[]> {
  if (orderIds.length === 0) return [];
  return db.select().from(notifications).where(inArray(notifications.orderId, orderIds)).orderBy(notifications.id);
}
