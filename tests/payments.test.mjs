import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../backend/db/schema.ts";
import { priceCart } from "../backend/orders/cart.ts";
import { createOrder, getOrderByToken, loadOrderableProducts } from "../backend/orders/store.ts";
import { AuthorizeNet, AuthorizeNetError, verifyWebhookSignature } from "../backend/payments/authorize-net.ts";
import { confirmPayment, handleWebhook, startCardPayment } from "../backend/payments/service.ts";
import { TestD1 } from "./support/d1.mjs";

const SIGNATURE_KEY = "56E529FE6C63D60E545F84686096E6AA01D5E18A119F18A130F7CFB3983104216979E95D84C91BDD382AA0875264A63940A2D0AA5548F6023B4C78A9D52C18DA";
const config = {
  taxBps: 825,
  payAtPickup: true,
  holdMinutes: 30,
  merchantName: "La Buena Smoke & Vape",
  authorizeNet: { apiLoginId: "login", transactionKey: "key", signatureKey: SIGNATURE_KEY, environment: "sandbox" },
};

/** A fake Authorize.net API: records requests, answers from a handler, prefixes the BOM like the real one. */
function fakeAuthorizeNet(handler) {
  const requests = [];
  const fetcher = async (url, init) => {
    const body = JSON.parse(init.body);
    requests.push({ url, body });
    const [name] = Object.keys(body);
    return new Response(`﻿${JSON.stringify(handler(name, body[name]))}`);
  };
  return { requests, fetcher };
}

const ok = (extra) => ({ ...extra, messages: { resultCode: "Ok", message: [{ code: "I00001", text: "Successful." }] } });

async function shopWithOrder() {
  const d1 = await TestD1.create();
  d1.db.exec("INSERT INTO products (sku, name, category_id, price_cents, stock, status) VALUES ('MINT', 'Geek Bar Pulse X2 50K Miami Mint Edition', 'vapes', 2499, 5, 'active')");
  const db = drizzle(d1, { schema });
  const cart = priceCart([{ sku: "MINT", quantity: 2 }], await loadOrderableProducts(db, ["MINT"]), 825);
  const created = await createOrder(db, {
    cart,
    customer: { name: "Sam Q Rivera", phone: "(512) 555-0134", email: "sam@example.com", notes: null },
    paymentMethod: "card",
    expiresAt: new Date(Date.now() + 30 * 60_000),
  });
  return { db, order: await getOrderByToken(db, created.token) };
}

test("the hosted payment request has Authorize.net's required key order, amounts and return links", async () => {
  const { order } = await shopWithOrder();
  const api = fakeAuthorizeNet(() => ok({ token: "hosted-token" }));
  const payment = await startCardPayment(config, order, "https://shop.test", api.fetcher);
  assert.deepEqual(payment, { formUrl: "https://test.authorize.net/payment/payment", token: "hosted-token" });

  const [{ url, body }] = api.requests;
  assert.equal(url, "https://apitest.authorize.net/xml/v1/request.api");
  const request = body.getHostedPaymentPageRequest;
  assert.deepEqual(Object.keys(request), ["merchantAuthentication", "refId", "transactionRequest", "hostedPaymentSettings"]);
  const transaction = request.transactionRequest;
  assert.deepEqual(Object.keys(transaction), ["transactionType", "amount", "order", "lineItems", "tax", "customer", "billTo"]);
  assert.equal(transaction.amount, "54.10"); // 2 x 24.99 + 8.25% tax
  assert.equal(transaction.tax.amount, "4.12");
  assert.deepEqual(transaction.order.invoiceNumber, order.number);
  assert.deepEqual(Object.keys(transaction.lineItems.lineItem[0]), ["itemId", "name", "quantity", "unitPrice"]);
  assert.equal(transaction.lineItems.lineItem[0].name.length, 31, "names are cut to Authorize.net's 31-character limit");
  assert.deepEqual(transaction.billTo, { firstName: "Sam Q", lastName: "Rivera" });
  const returnOptions = JSON.parse(request.hostedPaymentSettings.setting.find((s) => s.settingName === "hostedPaymentReturnOptions").settingValue);
  assert.equal(returnOptions.url, `https://shop.test/orders/${order.token}?payment=done`);
  assert.equal(returnOptions.cancelUrl, `https://shop.test/orders/${order.token}?payment=cancelled`);
});

test("errors from Authorize.net are reported with their message", async () => {
  const api = fakeAuthorizeNet(() => ({ messages: { resultCode: "Error", message: [{ code: "E00007", text: "User authentication failed due to invalid authentication values." }] } }));
  await assert.rejects(new AuthorizeNet(config.authorizeNet, api.fetcher).listUnsettledTransactions(), (error) => {
    assert.ok(error instanceof AuthorizeNetError);
    assert.equal(error.code, "E00007");
    return true;
  });
});

test("a returning customer's payment is confirmed from the unsettled transaction list", async () => {
  const { db, order } = await shopWithOrder();
  const transactions = [
    { transId: "1001", invoiceNumber: "LB-OTHER1", transactionStatus: "capturedPendingSettlement", settleAmount: 54.10 },
    { transId: "1002", invoiceNumber: order.number, transactionStatus: "declined", settleAmount: 54.10 },
  ];
  const api = fakeAuthorizeNet((name, request) => {
    assert.equal(name, "getUnsettledTransactionListRequest");
    assert.deepEqual(Object.keys(request), ["merchantAuthentication", "sorting", "paging"]);
    return ok({ transactions });
  });
  assert.equal(await confirmPayment(db, config, order, api.fetcher), false, "a declined card isn't a payment");

  transactions.push({ transId: "1003", invoiceNumber: order.number, transactionStatus: "capturedPendingSettlement", settleAmount: 54.10 });
  assert.equal(await confirmPayment(db, config, order, api.fetcher), true);
  const paid = await getOrderByToken(db, order.token);
  assert.deepEqual([paid.status, paid.paymentStatus, paid.transactionId], ["placed", "paid", "1003"]);
});

test("a payment for the wrong amount is not accepted", async () => {
  const { db, order } = await shopWithOrder();
  const api = fakeAuthorizeNet(() => ok({ transactions: [{ transId: "9", invoiceNumber: order.number, transactionStatus: "capturedPendingSettlement", settleAmount: 0.01 }] }));
  assert.equal(await confirmPayment(db, config, order, api.fetcher), false);
  assert.equal((await getOrderByToken(db, order.token)).status, "pending_payment");
});

const sign = (body, key) => `sha512=${createHmac("sha512", key).update(body).digest("hex").toUpperCase()}`;

test("webhook signatures are checked with the Signature Key, as text or hex-decoded", async () => {
  const body = '{"eventType":"net.authorize.payment.authcapture.created"}';
  assert.ok(await verifyWebhookSignature(body, sign(body, SIGNATURE_KEY), SIGNATURE_KEY));
  assert.ok(await verifyWebhookSignature(body, sign(body, Buffer.from(SIGNATURE_KEY, "hex")), SIGNATURE_KEY));
  assert.ok(!(await verifyWebhookSignature(`${body} `, sign(body, SIGNATURE_KEY), SIGNATURE_KEY)));
  assert.ok(!(await verifyWebhookSignature(body, sign(body, "wrong"), SIGNATURE_KEY)));
  assert.ok(!(await verifyWebhookSignature(body, null, SIGNATURE_KEY)));
});

test("a signed webhook marks the order paid only after the API confirms the transaction", async () => {
  const { db, order } = await shopWithOrder();
  const api = fakeAuthorizeNet((name, request) => {
    assert.equal(name, "getTransactionDetailsRequest");
    assert.equal(request.transId, "60123");
    return ok({ transaction: { transId: "60123", transactionStatus: "capturedPendingSettlement", responseCode: 1, settleAmount: 54.10, order: { invoiceNumber: order.number } } });
  });
  const event = JSON.stringify({ eventType: "net.authorize.payment.authcapture.created", payload: { entityName: "transaction", id: "60123", invoiceNumber: order.number, authAmount: 54.11 } });

  assert.equal(await handleWebhook(db, config, event, sign(event, "forged"), api.fetcher), 401);
  assert.equal(api.requests.length, 0);
  assert.equal(await handleWebhook(db, config, event, sign(event, SIGNATURE_KEY), api.fetcher), 200);
  assert.equal((await getOrderByToken(db, order.token)).paymentStatus, "paid");
  // Replays are harmless.
  assert.equal(await handleWebhook(db, config, event, sign(event, SIGNATURE_KEY), api.fetcher), 200);

  const other = JSON.stringify({ eventType: "net.authorize.payment.void.created", payload: { entityName: "transaction", id: "1" } });
  assert.equal(await handleWebhook(db, config, other, sign(other, SIGNATURE_KEY), api.fetcher), 200);
  assert.equal(api.requests.length, 2, "only capture events look up transactions");
});

test("scheduled upkeep records late payments before releasing expired holds", async () => {
  const { db, order } = await shopWithOrder();
  const { runOrderMaintenance } = await import("../backend/payments/service.ts");
  const api = fakeAuthorizeNet(() => ok({ transactions: [] }));
  assert.deepEqual(await runOrderMaintenance(db, config, api.fetcher), { paid: 0, expired: 0 });

  const paidApi = fakeAuthorizeNet(() => ok({ transactions: [{ transId: "77", invoiceNumber: order.number, transactionStatus: "capturedPendingSettlement", settleAmount: 54.10 }] }));
  assert.deepEqual(await runOrderMaintenance(db, config, paidApi.fetcher), { paid: 1, expired: 0 });
  assert.equal((await getOrderByToken(db, order.token)).status, "placed");
});
