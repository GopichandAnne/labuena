import assert from "node:assert/strict";
import test from "node:test";
import { applyPromotions, describePromotion, isLive, singleUnitPrice } from "../backend/promotions/engine.ts";

let nextId = 1;
const promo = (fields) => ({
  id: nextId++, name: fields.name ?? fields.type, percent: null, amountCents: null, quantity: null, getQuantity: null,
  appliesTo: "all", targets: [], code: null, minSubtotalCents: null, startsAt: null, endsAt: null, active: true, ...fields,
});
const line = (sku, unitPriceCents, quantity, extra = {}) => ({ sku, unitPriceCents, quantity, categoryId: "vapes", brand: "Geek Bar", ...extra });
const total = (result) => result.discountCents;

test("percent, amount and sale-price deals apply per unit", () => {
  const lines = [line("A", 2499, 2)];
  assert.equal(total(applyPromotions(lines, [promo({ type: "percent_off", percent: 20 })], null)), 1000); // 2 x $5.00 (rounded)
  assert.equal(total(applyPromotions(lines, [promo({ type: "amount_off", amountCents: 300 })], null)), 600);
  assert.equal(total(applyPromotions(lines, [promo({ type: "sale_price", amountCents: 1999 })], null)), 1000);
  assert.equal(total(applyPromotions(lines, [promo({ type: "sale_price", amountCents: 2999 })], null)), 0, "a sale price above the regular price does nothing");
});

test("bundles mix flavors and use the priciest units; leftovers pay full price", () => {
  const lines = [line("MINT", 2499, 2), line("ICE", 2199, 1), line("BERRY", 2299, 2)];
  const result = applyPromotions(lines, [promo({ name: "2 Geek Bars for $40", type: "bundle", quantity: 2, amountCents: 4000, appliesTo: "brands", targets: ["geek bar"] })], null);
  // Units sorted: 2499, 2499, 2299, 2299, 2199 -> two bundles, the $21.99 unit is left over.
  assert.equal(result.discountCents, (4998 - 4000) + (4598 - 4000));
  assert.deepEqual(result.discounts[0].skus.sort(), ["BERRY", "MINT"]);
});

test("buy X get Y discounts the cheapest unit in each group", () => {
  const lines = [line("A", 1000, 2), line("B", 600, 1), line("C", 400, 1)];
  const bogo = promo({ type: "buy_get", quantity: 1, getQuantity: 1, percent: 100 });
  // Sorted 1000, 1000, 600, 400 -> groups (1000, 1000) and (600, 400): free 1000 + free 400.
  assert.equal(total(applyPromotions(lines, [bogo], null)), 1400);
  const halfOff = promo({ type: "buy_get", quantity: 2, getQuantity: 1, percent: 50 });
  assert.equal(total(applyPromotions(lines, [halfOff], null)), 300); // group (1000, 1000, 600): 50% of 600
});

test("deals target categories, brands or SKUs", () => {
  const lines = [line("V1", 2000, 1), line("CIG", 1000, 1, { categoryId: "premium-cigars", brand: "Bobalu" })];
  assert.equal(total(applyPromotions(lines, [promo({ type: "percent_off", percent: 10, appliesTo: "categories", targets: ["premium-cigars"] })], null)), 100);
  assert.equal(total(applyPromotions(lines, [promo({ type: "percent_off", percent: 10, appliesTo: "brands", targets: ["BOBALU"] })], null)), 100);
  assert.equal(total(applyPromotions(lines, [promo({ type: "percent_off", percent: 10, appliesTo: "products", targets: ["v1"] })], null)), 200);
});

test("overlapping deals don't stack on a unit; the best one wins and the rest apply to what's left", () => {
  const lines = [line("A", 2000, 3)];
  const result = applyPromotions(lines, [
    promo({ name: "10% off", type: "percent_off", percent: 10 }),
    promo({ name: "2 for $30", type: "bundle", quantity: 2, amountCents: 3000 }),
  ], null);
  // Bundle saves $10 on two units; the third unit gets 10% ($2).
  assert.deepEqual(result.discounts.map(({ name, amountCents }) => [name, amountCents]), [["2 for $30", 1000], ["10% off", 200]]);
});

test("order-wide deals apply after item deals, with minimums, and only the best one", () => {
  const lines = [line("A", 3000, 2)];
  const result = applyPromotions(lines, [
    promo({ name: "Sale", type: "amount_off", amountCents: 500 }),
    promo({ name: "$10 off $50+", type: "order_off", amountCents: 1000, minSubtotalCents: 5000 }),
    promo({ name: "5% off", type: "order_off", percent: 5 }),
  ], null);
  assert.deepEqual(result.discounts.map(({ name, amountCents }) => [name, amountCents]), [["Sale", 1000], ["$10 off $50+", 1000]]);
  const small = applyPromotions([line("A", 3000, 1)], [promo({ type: "order_off", amountCents: 1000, minSubtotalCents: 5000 })], null);
  assert.equal(small.discountCents, 0);
});

test("code deals apply only with their code, and explain when they don't", () => {
  const lines = [line("A", 2000, 1)];
  const coded = promo({ name: "Welcome", type: "order_off", amountCents: 500, code: "welcome5", minSubtotalCents: 3000 });
  assert.equal(total(applyPromotions(lines, [coded], null)), 0);
  const short = applyPromotions(lines, [coded], " Welcome5 ");
  assert.equal(short.discountCents, 0);
  assert.equal(short.codeMessage, "Add $10.00 more to use this code.");
  const ok = applyPromotions([line("A", 2000, 2)], [coded], "WELCOME5");
  assert.deepEqual([ok.discountCents, ok.appliedCode, ok.codeMessage], [500, "WELCOME5", null]);
  assert.equal(applyPromotions(lines, [coded], "NOPE").codeMessage, "That code isn't valid or has expired.");
});

test("inactive, future and expired deals don't apply", () => {
  const now = new Date("2026-12-05T12:00:00Z");
  assert.ok(isLive(promo({ startsAt: "2026-12-01 00:00:00", endsAt: "2026-12-31 00:00:00" }), now));
  assert.ok(!isLive(promo({ startsAt: "2026-12-06 00:00:00" }), now));
  assert.ok(!isLive(promo({ endsAt: "2026-12-05 11:59:59" }), now));
  assert.ok(!isLive(promo({ active: false }), now));
});

test("labels and catalog prices", () => {
  assert.equal(describePromotion({ type: "bundle", quantity: 2, amountCents: 4000 }), "2 for $40");
  assert.equal(describePromotion({ type: "buy_get", quantity: 1, getQuantity: 1, percent: 100 }), "Buy 1, get 1 free");
  assert.equal(describePromotion({ type: "buy_get", quantity: 2, getQuantity: 1, percent: 50 }), "Buy 2, get 1 50% off");
  assert.equal(describePromotion({ type: "order_off", amountCents: 1000, minSubtotalCents: 5000 }), "$10 off orders $50+");
  assert.equal(describePromotion({ type: "sale_price", amountCents: 1999 }), "Sale $19.99");
  assert.equal(singleUnitPrice(2499, [promo({ type: "percent_off", percent: 20 }), promo({ type: "sale_price", amountCents: 2100 })]), 1999);
  assert.equal(singleUnitPrice(2499, [promo({ type: "percent_off", percent: 20, code: "X" })]), 2499, "code deals don't change the shown price");
});
