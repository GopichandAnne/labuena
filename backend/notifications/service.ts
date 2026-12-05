import { waitUntil } from "cloudflare:workers";
import { and, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { notifications, orders, type NotificationKind, type NotificationRow } from "../db/schema.ts";
import { sqlTimestamp } from "../orders/codes.ts";
import { shopInfo, twilioConfig } from "./config.ts";
import { orderMessage, type ShopInfo } from "./messages.ts";
import { sendSms, toE164, type TwilioConfig } from "./twilio.ts";

export const MAX_ATTEMPTS = 3;

export type Notifier = { twilio: TwilioConfig | null; shop: ShopInfo; fetcher?: typeof fetch };

export function defaultNotifier(): Notifier {
  return { twilio: twilioConfig(), shop: shopInfo() };
}

/** Is texting set up, so checkout can offer it? */
export function smsAvailable(): boolean {
  return twilioConfig() !== null;
}

async function deliver(db: Database, notifier: Notifier, notification: NotificationRow): Promise<NotificationRow["status"]> {
  if (!notifier.twilio) return notification.status;
  const result = await sendSms(notifier.twilio, notification.toPhone, notification.body, notifier.fetcher);
  const status = result.ok ? "sent" : result.optedOut ? "opted_out" : "failed";
  await db
    .update(notifications)
    .set({
      status,
      // A permanent failure (bad number, landline) uses up the retries.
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
  if (kind === "placed") return status === "placed" || status === "ready";
  if (kind === "ready") return status === "ready";
  return status === "cancelled";
}

/**
 * Texts the customer about their order, if they opted in and texting is set
 * up. Each kind is sent at most once per order. Never throws: a texting
 * problem must not break placing or updating an order.
 */
export async function notifyOrder(db: Database, orderId: number, kind: NotificationKind, notifier: Notifier = defaultNotifier()): Promise<void> {
  try {
    if (!notifier.twilio) return;
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
    if (!order?.smsOptIn || !stillRelevant(kind, order.status)) return;
    const to = toE164(order.customerPhone);
    if (!to) return;

    // Only tell people about a cancellation if they were told about the order.
    if (kind === "cancelled") {
      const [placed] = await db
        .select({ id: notifications.id })
        .from(notifications)
        .where(and(eq(notifications.orderId, orderId), eq(notifications.kind, "placed"), eq(notifications.status, "sent")));
      if (!placed) return;
    }

    const [queued] = await db
      .insert(notifications)
      .values({ orderId, kind, toPhone: to, body: orderMessage(kind, order, notifier.shop) })
      .onConflictDoNothing()
      .returning();
    if (queued) await deliver(db, notifier, queued);
  } catch (error) {
    console.error(`Couldn't text about order ${orderId} (${kind})`, error);
  }
}

/**
 * Runs notifyOrder after the response is sent where the runtime allows it
 * (so customers and staff don't wait for Twilio), otherwise right away.
 */
export async function notifyOrderInBackground(db: Database, orderId: number, kind: NotificationKind): Promise<void> {
  const task = notifyOrder(db, orderId, kind);
  if (typeof waitUntil === "function") waitUntil(task);
  else await task;
}

/** Retries texts that failed or never went out, for up to a day. Used by the scheduled job. */
export async function retryNotifications(db: Database, notifier: Notifier = defaultNotifier(), now = new Date()): Promise<number> {
  if (!notifier.twilio) return 0;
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
