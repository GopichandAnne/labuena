import assert from "node:assert/strict";
import test from "node:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../backend/db/schema.ts";
import { orderMessage } from "../backend/notifications/messages.ts";
import { MAX_ATTEMPTS, notifyOrder, retryNotifications } from "../backend/notifications/service.ts";
import { sendSms, toE164 } from "../backend/notifications/twilio.ts";
import { priceCart } from "../backend/orders/cart.ts";
import { applyStaffAction, createOrder, loadOrderableProducts } from "../backend/orders/store.ts";
import { TestD1 } from "./support/d1.mjs";

const shop = { name: "La Buena Smoke & Vape", smsName: "La Buena", address: "10014 N Lamar Blvd, Austin", phone: "(512) 568-7868", siteUrl: "https://shop.test" };
const twilio = { accountSid: "AC123", authToken: "secret", messagingServiceSid: "MG456" };

/** A fake Twilio that records messages and answers with the given responses in turn (default: success). */
function fakeTwilio(...responses) {
  const sent = [];
  const fetcher = async (url, init) => {
    sent.push({ url, auth: init.headers.authorization, form: Object.fromEntries(new URLSearchParams(init.body)) });
    const next = responses.shift() ?? { status: 201, body: { sid: `SM${sent.length}` } };
    return new Response(JSON.stringify(next.body), { status: next.status });
  };
  return { sent, notifier: { twilio, shop, fetcher } };
}

async function shopWithOrder({ smsOptIn = true, paymentMethod = "pickup" } = {}) {
  const d1 = await TestD1.create();
  d1.db.exec("INSERT INTO products (sku, name, category_id, price_cents, stock, status) VALUES ('MINT', 'Geek Bar Mint', 'vapes', 2499, 5, 'active')");
  const db = drizzle(d1, { schema });
  const cart = priceCart([{ sku: "MINT", quantity: 1 }], await loadOrderableProducts(db, ["MINT"]), 825);
  const order = await createOrder(db, {
    cart,
    customer: { name: "Sam Rivera", phone: "(512) 555-0134", email: null, notes: null, smsOptIn },
    paymentMethod,
    expiresAt: paymentMethod === "card" ? new Date(Date.now() + 1_800_000) : null,
  });
  return { d1, db, order };
}

const texts = (db) => db.select().from(schema.notifications).orderBy(schema.notifications.id);

test("messages are short, transactional, name no products, and say how to opt out", () => {
  const order = { number: "LB-7K3D9Q", token: "tok", status: "ready", paymentMethod: "pickup", paymentStatus: "unpaid", totalCents: 2705 };
  const placed = orderMessage("placed", order, shop);
  const ready = orderMessage("ready", order, shop);
  const cancelled = orderMessage("cancelled", { ...order, paymentStatus: "refund_due" }, shop);
  assert.equal(placed, "La Buena: we got order LB-7K3D9Q. We'll text you when it's ready for pickup. https://shop.test/orders/tok Reply STOP to opt out.");
  assert.match(ready, /ready for pickup at 10014 N Lamar Blvd, Austin\. Bring a photo ID showing you're 21\+\. Total \$27\.05, pay at pickup: cash or card\./);
  assert.doesNotMatch(orderMessage("ready", { ...order, paymentStatus: "paid" }, shop), /pay at pickup/);
  assert.match(cancelled, /will be refunded/);
  for (const message of [placed, ready, cancelled]) {
    assert.match(message, /Reply STOP to opt out\.$/);
    assert.doesNotMatch(message, /vape|cigar|tobacco|hookah|mint/i);
    assert.ok(message.length <= 306, `fits in two SMS segments: ${message.length}`);
  }
  assert.doesNotMatch(orderMessage("placed", order, { ...shop, siteUrl: null }), /https/);
});

test("phone numbers are converted to E.164", () => {
  assert.equal(toE164("(512) 555-0134"), "+15125550134");
  assert.equal(toE164("+1 512 555 0134"), "+15125550134");
  assert.equal(toE164("555-0134"), null);
});

test("the Twilio request is authenticated and uses the Messaging Service", async () => {
  const fake = fakeTwilio();
  assert.deepEqual(await sendSms(twilio, "+15125550134", "hi", fake.notifier.fetcher), { ok: true, providerId: "SM1" });
  const [{ url, auth, form }] = fake.sent;
  assert.equal(url, "https://api.twilio.com/2010-04-01/Accounts/AC123/Messages.json");
  assert.equal(auth, `Basic ${Buffer.from("AC123:secret").toString("base64")}`);
  assert.deepEqual(form, { To: "+15125550134", Body: "hi", MessagingServiceSid: "MG456" });

  const optedOut = fakeTwilio({ status: 400, body: { code: 21610, message: "Attempt to send to unsubscribed recipient" } });
  const result = await sendSms(twilio, "+15125550134", "hi", optedOut.notifier.fetcher);
  assert.deepEqual([result.ok, result.optedOut, result.retryable], [false, true, false]);

  const down = await sendSms(twilio, "+15125550134", "hi", async () => { throw new Error("network"); });
  assert.deepEqual([down.ok, down.retryable], [false, true]);
});

test("customers who opted in get each text once; others get none", async () => {
  const { db, order } = await shopWithOrder();
  const fake = fakeTwilio();
  await notifyOrder(db, order.id, "placed", fake.notifier);
  await notifyOrder(db, order.id, "placed", fake.notifier);
  assert.equal(fake.sent.length, 1, "no duplicate texts");
  assert.equal(fake.sent[0].form.To, "+15125550134");

  // "ready" only makes sense once the order is ready.
  await notifyOrder(db, order.id, "ready", fake.notifier);
  assert.equal(fake.sent.length, 1);
  await applyStaffAction(db, order.id, "ready");
  await notifyOrder(db, order.id, "ready", fake.notifier);
  assert.deepEqual((await texts(db)).map(({ kind, status, providerId }) => [kind, status, providerId]), [["placed", "sent", "SM1"], ["ready", "sent", "SM2"]]);

  const quiet = await shopWithOrder({ smsOptIn: false });
  const none = fakeTwilio();
  await notifyOrder(quiet.db, quiet.order.id, "placed", none.notifier);
  assert.equal(none.sent.length, 0);
});

test("a cancellation is only texted to customers who were told about the order", async () => {
  const abandoned = await shopWithOrder({ paymentMethod: "card" });
  const fake = fakeTwilio();
  await applyStaffAction(abandoned.db, abandoned.order.id, "cancel");
  await notifyOrder(abandoned.db, abandoned.order.id, "cancelled", fake.notifier);
  assert.equal(fake.sent.length, 0);

  const placed = await shopWithOrder();
  await notifyOrder(placed.db, placed.order.id, "placed", fake.notifier);
  await applyStaffAction(placed.db, placed.order.id, "cancel");
  await notifyOrder(placed.db, placed.order.id, "cancelled", fake.notifier);
  assert.equal(fake.sent.length, 2);
  assert.match(fake.sent[1].form.Body, /was cancelled/);
});

test("failed texts are retried, opt-outs and permanent errors are not, and stale ones are skipped", async () => {
  const { db, order } = await shopWithOrder();
  const flaky = fakeTwilio({ status: 503, body: { message: "Service unavailable" } });
  await notifyOrder(db, order.id, "placed", flaky.notifier);
  assert.equal((await texts(db))[0].status, "failed");
  assert.equal(await retryNotifications(db, flaky.notifier), 1);
  assert.equal((await texts(db))[0].status, "sent");
  assert.equal(await retryNotifications(db, flaky.notifier), 0, "sent texts aren't resent");

  const second = await shopWithOrder();
  const badNumber = fakeTwilio({ status: 400, body: { code: 21614, message: "'To' number is not a valid mobile number" } });
  await notifyOrder(second.db, second.order.id, "placed", badNumber.notifier);
  const [failed] = await texts(second.db);
  assert.deepEqual([failed.status, failed.attempts], ["failed", MAX_ATTEMPTS]);
  assert.equal(await retryNotifications(second.db, badNumber.notifier), 0);
  assert.equal(badNumber.sent.length, 1);

  // A "ready" text that never went out is dropped once the order is picked up.
  const third = await shopWithOrder();
  const down = fakeTwilio({ status: 500, body: {} });
  await applyStaffAction(third.db, third.order.id, "ready");
  await notifyOrder(third.db, third.order.id, "ready", down.notifier);
  await applyStaffAction(third.db, third.order.id, "picked_up", { handover: { idType: "drivers_license", ageConfirmed: true, nameMatches: true, checkedBy: "Test Staff", signerName: null, signatureKey: null, at: "2026-12-06T00:00:00Z" } });
  assert.equal(await retryNotifications(third.db, down.notifier), 0);
  assert.match((await texts(third.db))[0].error, /moved on/);
});

test("nothing is sent when Twilio isn't configured", async () => {
  const { db, order } = await shopWithOrder();
  await notifyOrder(db, order.id, "placed", { twilio: null, shop });
  assert.deepEqual(await texts(db), []);
});

import { sendEmail } from "../backend/notifications/email.ts";
import { escapeHtml, orderEmail } from "../backend/notifications/receipts.ts";

const emailConfig = { apiKey: "re_test", from: "La Buena Smoke & Vape <orders@shop.test>", replyTo: "hello@shop.test" };

/** Fake Resend + Twilio: records each request by service. */
function fakeProviders(...emailResponses) {
  const emails = [];
  const texts = [];
  const fetcher = async (url, init) => {
    if (String(url).startsWith("https://api.resend.com/")) {
      emails.push({ auth: init.headers.authorization, body: JSON.parse(init.body) });
      const next = emailResponses.shift() ?? { status: 200, body: { id: `em_${emails.length}` } };
      return new Response(JSON.stringify(next.body), { status: next.status });
    }
    texts.push(Object.fromEntries(new URLSearchParams(init.body)));
    return new Response(JSON.stringify({ sid: `SM${texts.length}` }), { status: 201 });
  };
  return { emails, texts, notifier: { twilio, email: emailConfig, shop, fetcher } };
}

const receiptOrder = {
  number: "LB-7K3D9Q", token: "tok", customerName: "Sam <b>Rivera</b>", paymentMethod: "card", paymentStatus: "paid",
  subtotalCents: 4998, taxCents: 412, totalCents: 5410, transactionId: "60123", createdAt: "2026-12-05 23:20:00",
  fulfillment: "pickup", deliveryAddress: null, deliveryFeeCents: 0, discounts: [],
  items: [{ name: "Geek Bar Pulse · Miami Mint", quantity: 2, unitPriceCents: 2499 }],
};

test("receipt emails itemize the order, escape customer text, and differ for paid and pay-at-pickup", () => {
  const paid = orderEmail("placed", receiptOrder, shop);
  assert.equal(paid.subject, "Receipt for order LB-7K3D9Q");
  assert.match(paid.text, /2 × Geek Bar Pulse · Miami Mint — \$49\.98/);
  assert.match(paid.text, /Sales tax: \$4\.12\nTotal: \$54\.10\nPaid \$54\.10 by card \(transaction 60123\)\./);
  assert.match(paid.text, /Dec 5, 2026, 5:20 PM/, "shown in Austin time");
  assert.match(paid.html, /Hi Sam,/);
  assert.match(paid.html, /href="https:\/\/shop\.test\/orders\/tok"/);
  assert.doesNotMatch(paid.html, /<b>Rivera/);

  const pickup = orderEmail("placed", { ...receiptOrder, paymentMethod: "pickup", paymentStatus: "unpaid", transactionId: null }, shop);
  assert.equal(pickup.subject, "Order LB-7K3D9Q confirmed");
  assert.match(pickup.text, /Pay \$54\.10 at pickup: cash or card\./);

  const cancelled = orderEmail("cancelled", { ...receiptOrder, paymentStatus: "refund_due" }, shop);
  assert.match(cancelled.text, /was cancelled\. Your card payment of \$54\.10 will be refunded/);
  assert.equal(escapeHtml(`<a href="x">&'`), "&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
});

test("the Resend request carries the key, sender, reply-to and both bodies", async () => {
  const fake = fakeProviders();
  const result = await sendEmail(emailConfig, "sam@example.com", { subject: "S", html: "<p>H</p>", text: "T" }, fake.notifier.fetcher);
  assert.deepEqual(result, { ok: true, providerId: "em_1" });
  assert.equal(fake.emails[0].auth, "Bearer re_test");
  assert.deepEqual(fake.emails[0].body, { from: emailConfig.from, to: ["sam@example.com"], subject: "S", html: "<p>H</p>", text: "T", reply_to: "hello@shop.test" });

  const invalid = fakeProviders({ status: 422, body: { name: "validation_error", message: "Invalid `to` field." } });
  const failed = await sendEmail(emailConfig, "nope", { subject: "S", html: "H", text: "T" }, invalid.notifier.fetcher);
  assert.deepEqual([failed.ok, failed.retryable], [false, false]);
});

test("customers with an email get a receipt (no opt-in needed) and a cancellation notice, but no 'ready' email", async () => {
  const d1 = await TestD1.create();
  d1.db.exec("INSERT INTO products (sku, name, category_id, price_cents, stock, status) VALUES ('MINT', 'Geek Bar Mint', 'vapes', 2499, 5, 'active')");
  const db = drizzle(d1, { schema });
  const cart = priceCart([{ sku: "MINT", quantity: 1 }], await loadOrderableProducts(db, ["MINT"]), 825);
  const order = await createOrder(db, {
    cart, customer: { name: "Jo Park", phone: "(737) 555-0188", email: "jo@example.com", notes: null, smsOptIn: false }, paymentMethod: "pickup", expiresAt: null,
  });
  const fake = fakeProviders();

  await notifyOrder(db, order.id, "placed", fake.notifier);
  assert.equal(fake.emails.length, 1);
  assert.equal(fake.texts.length, 0, "no texts without opt-in");
  assert.equal(fake.emails[0].body.to[0], "jo@example.com");
  assert.match(fake.emails[0].body.text, /1 × Geek Bar Mint — \$24\.99/);

  await applyStaffAction(db, order.id, "ready");
  await notifyOrder(db, order.id, "ready", fake.notifier);
  assert.equal(fake.emails.length, 1);

  await applyStaffAction(db, order.id, "cancel");
  await notifyOrder(db, order.id, "cancelled", fake.notifier);
  assert.equal(fake.emails.length, 2);
  assert.match(fake.emails[1].body.subject, /was cancelled/);
  assert.deepEqual((await texts(db)).map(({ channel, kind, status }) => [channel, kind, status]), [["email", "placed", "sent"], ["email", "cancelled", "sent"]]);
});

test("a failed receipt is retried with the same content", async () => {
  const { db, order } = await shopWithOrder({ smsOptIn: false });
  await db.update(schema.orders).set({ customerEmail: "sam@example.com" });
  const flaky = fakeProviders({ status: 500, body: { message: "oops" } });
  await notifyOrder(db, order.id, "placed", flaky.notifier);
  assert.equal((await texts(db))[0].status, "failed");
  assert.equal(await retryNotifications(db, flaky.notifier), 1);
  assert.deepEqual(flaky.emails[0].body, flaky.emails[1].body);
});
