import type { Database } from "../db/index.ts";
import type { CheckoutConfig } from "../orders/config.ts";
import { expireUnpaidOrders, getOrderByNumber, listPendingCardOrders, recordPayment, type OrderWithItems } from "../orders/store.ts";
import { notifyOrderInBackground } from "../notifications/service.ts";
import { AuthorizeNet, verifyWebhookSignature, type TransactionSummary } from "./authorize-net.ts";

export type HostedPayment = { formUrl: string; token: string };

export class PaymentsUnavailable extends Error {}

function client(config: CheckoutConfig, fetcher?: typeof fetch): AuthorizeNet {
  if (!config.authorizeNet) throw new PaymentsUnavailable("Card payments aren't set up.");
  return new AuthorizeNet(config.authorizeNet, fetcher);
}

/** Starts Authorize.net's hosted payment page for an unpaid card order. */
export async function startCardPayment(
  config: CheckoutConfig,
  order: OrderWithItems,
  origin: string,
  fetcher?: typeof fetch,
): Promise<HostedPayment> {
  const authorizeNet = client(config, fetcher);
  const orderUrl = `${origin}/orders/${order.token}`;
  const token = await authorizeNet.getHostedPaymentToken({
    invoiceNumber: order.number,
    description: `${config.merchantName} pickup order ${order.number}`,
    amountCents: order.totalCents,
    taxCents: order.taxCents,
    lineItems: order.items.map((item) => ({ itemId: item.sku, name: item.name, quantity: item.quantity, unitPriceCents: item.unitPriceCents })),
    customer: { name: order.customerName, email: order.customerEmail },
    returnUrl: `${orderUrl}?payment=done`,
    cancelUrl: `${orderUrl}?payment=cancelled`,
    merchantName: config.merchantName,
  });
  return { formUrl: authorizeNet.hostedFormUrl, token };
}

/**
 * Records a captured transaction against its order, if the amount matches.
 * Returns what happened, for logging.
 */
async function applyTransaction(db: Database, transaction: TransactionSummary): Promise<string> {
  if (!transaction.captured) return `transaction ${transaction.transId} is ${transaction.status}`;
  if (!transaction.invoiceNumber) return `transaction ${transaction.transId} has no invoice number`;
  const order = await getOrderByNumber(db, transaction.invoiceNumber);
  if (!order) return `no order ${transaction.invoiceNumber}`;
  if (transaction.amountCents !== order.totalCents) {
    console.error(`Payment ${transaction.transId} for ${order.number} is ${transaction.amountCents} cents; the order total is ${order.totalCents}.`);
    return "amount mismatch";
  }
  if (!(await recordPayment(db, order.id, transaction.transId))) return "already recorded";
  // Text the customer now that the order is really placed (not for late payments on released orders).
  if (order.status === "pending_payment") await notifyOrderInBackground(db, order.id, "placed");
  return `recorded payment for ${order.number}`;
}

/**
 * Asks Authorize.net whether an unpaid card order has been paid. Used when the
 * customer returns from the payment page and by the scheduled check, so
 * payments are recorded even if webhooks aren't configured or are delayed.
 */
export async function confirmPayment(db: Database, config: CheckoutConfig, order: OrderWithItems | { status: string; number: string }, fetcher?: typeof fetch): Promise<boolean> {
  if (order.status !== "pending_payment" || !config.authorizeNet) return false;
  const transactions = await client(config, fetcher).listUnsettledTransactions();
  const match = transactions.find((transaction) => transaction.invoiceNumber === order.number && transaction.captured);
  return match ? (await applyTransaction(db, match)).startsWith("recorded") : false;
}

/**
 * Handles an Authorize.net webhook. The signature is checked, then the
 * transaction is re-read from the API, so a forged or replayed notification
 * can't mark an order paid. Returns the HTTP status to answer with.
 */
export async function handleWebhook(db: Database, config: CheckoutConfig, body: string, signature: string | null, fetcher?: typeof fetch): Promise<number> {
  const signatureKey = config.authorizeNet?.signatureKey;
  if (!signatureKey) return 404;
  if (!(await verifyWebhookSignature(body, signature, signatureKey))) return 401;

  let event: { eventType?: string; payload?: { id?: string | number; entityName?: string } };
  try {
    event = JSON.parse(body);
  } catch {
    return 400;
  }
  const isCapture = /^net\.authorize\.payment\.(authcapture|capture|priorAuthCapture)\.created$/.test(event.eventType ?? "");
  if (!isCapture || event.payload?.entityName !== "transaction" || event.payload.id == null) return 200;

  const outcome = await applyTransaction(db, await client(config, fetcher).getTransaction(String(event.payload.id)));
  console.log(`Authorize.net webhook ${event.eventType}: ${outcome}`);
  return 200;
}

/**
 * Scheduled upkeep (see triggers in wrangler.jsonc): records payments for card
 * orders still marked unpaid, then releases unpaid orders whose hold ran out.
 * Payments are checked first so an order paid just before expiry isn't lost.
 */
export async function runOrderMaintenance(db: Database, config: CheckoutConfig, fetcher?: typeof fetch): Promise<{ paid: number; expired: number }> {
  let paid = 0;
  const pending = await listPendingCardOrders(db);
  if (pending.length && config.authorizeNet) {
    const transactions = await client(config, fetcher).listUnsettledTransactions();
    const numbers = new Set(pending.map((order) => order.number));
    for (const transaction of transactions) {
      if (transaction.invoiceNumber && numbers.has(transaction.invoiceNumber) && transaction.captured) {
        if ((await applyTransaction(db, transaction)).startsWith("recorded")) paid++;
      }
    }
  }
  const expired = await expireUnpaidOrders(db);
  return { paid, expired: expired.length };
}
