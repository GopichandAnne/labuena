import assert from "node:assert/strict";
import test from "node:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../backend/db/schema.ts";
import { StockAlertError, createStockAlert, readStockAlertRequest, sendBackInStockAlerts } from "../backend/stock-alerts/service.ts";
import { TestD1 } from "./support/d1.mjs";

const shop = { name: "La Buena Smoke & Vape", smsName: "La Buena", address: "10014 N Lamar Blvd, Austin", phone: "(512) 568-7868", siteUrl: "https://shop.test" };
const twilio = { accountSid: "AC123", authToken: "secret", messagingServiceSid: "MG456" };
const email = { apiKey: "re_test", from: "La Buena <orders@shop.test>", replyTo: null };

async function setUp() {
  const d1 = await TestD1.create();
  d1.db.exec(`INSERT INTO products (sku, name, category_id, price_cents, stock, status, out_of_stock) VALUES
    ('BW', 'Backwoods Honey', 'cigars-wraps', 799, NULL, 'active', 1),
    ('ZZ', 'Zig-Zag Cones', 'daily-essentials', 349, NULL, 'active', 0)`);
  const sent = [];
  const fetcher = async (url, init) => {
    sent.push({ url: String(url), body: String(init.body) });
    return new Response(JSON.stringify(String(url).includes("twilio") ? { sid: "SM1" } : { id: "em_1" }), { status: 200 });
  };
  return { d1, db: drizzle(d1, { schema }), sent, notifier: { twilio, email, shop, fetcher } };
}

test("a notify-me request needs a contact, and agreement before texting", () => {
  assert.throws(() => readStockAlertRequest({ sku: "BW" }), /phone number or an email/);
  assert.throws(() => readStockAlertRequest({ sku: "BW", phone: "512 555 0134" }), /Tick the box/);
  assert.throws(() => readStockAlertRequest({ sku: "BW", phone: "555" , smsConsent: true }), /10-digit/);
  assert.deepEqual(readStockAlertRequest({ sku: "BW", phone: "512 555 0134", smsConsent: true, email: "" }), { sku: "BW", phone: "(512) 555-0134", email: null });
});

test("customers are told once when an out-of-stock product is back; texts don't name it", async () => {
  const { d1, db, sent, notifier } = await setUp();
  await assert.rejects(createStockAlert(db, { sku: "ZZ", phone: null, email: "a@b.co" }, notifier), /in stock now/);
  await assert.rejects(createStockAlert(db, { sku: "NOPE", phone: null, email: "a@b.co" }, notifier), StockAlertError);
  assert.deepEqual(await createStockAlert(db, { sku: "BW", phone: "(512) 555-0134", email: "Sam@Example.com" }, notifier), { channels: ["sms", "email"] });
  await createStockAlert(db, { sku: "BW", phone: "(512) 555-0134", email: null }, notifier); // asking twice is fine

  assert.equal(await sendBackInStockAlerts(db, notifier), 0, "still out of stock");
  d1.db.exec("UPDATE products SET out_of_stock = 0 WHERE sku = 'BW'");
  assert.equal(await sendBackInStockAlerts(db, notifier), 2);
  const text = sent.find((message) => message.url.includes("twilio"));
  assert.match(decodeURIComponent(text.body.replace(/\+/g, " ")), /^To=\+15125550134.*La Buena: the item you asked us to watch is back in stock\. https:\/\/shop\.test\/catalog\?q=BW Reply STOP/);
  assert.doesNotMatch(text.body, /Backwoods/);
  assert.match(sent.find((message) => message.url.includes("resend")).body, /Back in stock: Backwoods Honey/);
  assert.equal(await sendBackInStockAlerts(db, notifier), 0, "only once");
});
