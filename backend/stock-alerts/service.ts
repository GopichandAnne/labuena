import { and, eq, inArray, lt, sql } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { products, stockAlerts } from "../db/schema.ts";
import { availableUnits } from "../orders/store.ts";
import { normalizeUsPhone } from "../orders/customer.ts";
import { sendEmail } from "../notifications/email.ts";
import { defaultNotifier, MAX_ATTEMPTS, type Notifier } from "../notifications/service.ts";
import { sendSms, toE164 } from "../notifications/twilio.ts";

export class StockAlertError extends Error {}

export type StockAlertRequest = { sku: string; phone: string | null; email: string | null };

/** Validates a "notify me" request. A phone number needs the box ticked agreeing to one text. */
export function readStockAlertRequest(value: unknown): StockAlertRequest {
  const input = (value ?? {}) as Record<string, unknown>;
  const sku = typeof input.sku === "string" ? input.sku.trim().slice(0, 64) : "";
  if (!sku) throw new StockAlertError("Choose a product.");
  const phoneText = typeof input.phone === "string" ? input.phone.trim() : "";
  const emailText = typeof input.email === "string" ? input.email.trim().slice(0, 120) : "";
  const phone = phoneText ? normalizeUsPhone(phoneText) : null;
  if (phoneText && !phone) throw new StockAlertError("Enter a 10-digit US phone number.");
  if (phone && input.smsConsent !== true) throw new StockAlertError("Tick the box to agree to one text, or leave the phone number blank.");
  const email = emailText || null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new StockAlertError("Enter a valid email address.");
  if (!phone && !email) throw new StockAlertError("Enter a phone number or an email address.");
  return { sku, phone, email };
}

/** Saves the request. Only for listed products that can't be ordered right now. Asking twice is fine. */
export async function createStockAlert(db: Database, request: StockAlertRequest, notifier: Notifier = defaultNotifier()): Promise<{ channels: ("sms" | "email")[] }> {
  const [product] = await db
    .select({ sku: products.sku, status: products.status, available: availableUnits })
    .from(products)
    .where(eq(products.sku, request.sku));
  if (!product || product.status !== "active") throw new StockAlertError("That product isn't listed.");
  if (product.available === null || product.available > 0) throw new StockAlertError("Good news: it's in stock now.");

  const rows: { sku: string; channel: "sms" | "email"; recipient: string }[] = [];
  const phone = request.phone ? toE164(request.phone) : null;
  if (phone && notifier.twilio) rows.push({ sku: product.sku, channel: "sms", recipient: phone });
  if (request.email && notifier.email) rows.push({ sku: product.sku, channel: "email", recipient: request.email.toLowerCase() });
  if (!rows.length) throw new StockAlertError(request.email ? "Email alerts aren't set up yet. Try a phone number, or call the shop." : "Text alerts aren't set up yet. Try an email address, or call the shop.");

  for (const row of rows) {
    // Asking again after an alert was sent starts a new wait.
    await db
      .insert(stockAlerts)
      .values(row)
      .onConflictDoUpdate({
        target: [stockAlerts.sku, stockAlerts.channel, stockAlerts.recipient],
        set: { status: "pending", attempts: 0, error: null, sentAt: null, createdAt: sql`CURRENT_TIMESTAMP` },
        setWhere: sql`${stockAlerts.status} <> 'opted_out'`,
      });
  }
  return { channels: rows.map((row) => row.channel) };
}

/** Which ways to be notified are available, so the storefront only offers those. */
export function stockAlertChannels(notifier: Notifier = defaultNotifier()): ("sms" | "email")[] {
  return [...(notifier.twilio ? (["sms"] as const) : []), ...(notifier.email ? (["email"] as const) : [])];
}

const PER_RUN = 50;

/**
 * Sends waiting alerts for products that can be ordered again. Texts never name
 * the product (carriers filter tobacco wording); emails do. Never throws.
 */
export async function sendBackInStockAlerts(db: Database, notifier: Notifier = defaultNotifier()): Promise<number> {
  try {
    const due = await db
      .select({ alert: stockAlerts, name: products.name })
      .from(stockAlerts)
      .innerJoin(products, eq(products.sku, stockAlerts.sku))
      .where(
        and(
          inArray(stockAlerts.status, ["pending"]),
          lt(stockAlerts.attempts, MAX_ATTEMPTS),
          eq(products.status, "active"),
          sql`(${availableUnits} IS NULL OR ${availableUnits} > 0)`,
        ),
      )
      .limit(PER_RUN);

    let sent = 0;
    for (const { alert, name } of due) {
      const link = notifier.shop.siteUrl ? ` ${notifier.shop.siteUrl}/catalog?q=${encodeURIComponent(alert.sku)}` : "";
      const result =
        alert.channel === "sms"
          ? notifier.twilio
            ? await sendSms(notifier.twilio, alert.recipient, `${notifier.shop.smsName}: the item you asked us to watch is back in stock.${link} Reply STOP to opt out.`, notifier.fetcher)
            : null
          : notifier.email
            ? await sendEmail(
                notifier.email,
                alert.recipient,
                {
                  subject: `Back in stock: ${name}`,
                  text: `Good news: ${name} is back in stock at ${notifier.shop.name}.${link ? `\n\nOrder it here:${link}` : ""}\n\nYou asked us to tell you once; we won't email you about it again.\n\n${notifier.shop.name}\n${notifier.shop.address}\n${notifier.shop.phone}`,
                  html: `<p>Good news: <b>${escapeHtml(name)}</b> is back in stock at ${escapeHtml(notifier.shop.name)}.</p>${link ? `<p><a href="${escapeHtml(link.trim())}">Order it here</a></p>` : ""}<p style="color:#666;font-size:13px">You asked us to tell you once; we won't email you about it again.<br>${escapeHtml(notifier.shop.name)} · ${escapeHtml(notifier.shop.address)} · ${escapeHtml(notifier.shop.phone)}</p>`,
                },
                notifier.fetcher,
              )
            : null;
      if (!result) continue;
      if (result.ok) sent++;
      await db
        .update(stockAlerts)
        .set({
          status: result.ok ? "sent" : "optedOut" in result && result.optedOut ? "opted_out" : !result.retryable || alert.attempts + 1 >= MAX_ATTEMPTS ? "failed" : "pending",
          attempts: sql`${stockAlerts.attempts} + 1`,
          error: result.ok ? null : result.error,
          sentAt: result.ok ? sql`CURRENT_TIMESTAMP` : null,
        })
        .where(eq(stockAlerts.id, alert.id));
    }
    return sent;
  } catch (error) {
    console.error("Back-in-stock alerts failed", error);
    return 0;
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}
