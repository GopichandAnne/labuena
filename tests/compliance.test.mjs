import assert from "node:assert/strict";
import test from "node:test";
import { ageFromBirthDate } from "../backend/age/gate.ts";
import { decodeSignature, readHandover } from "../backend/compliance/handover.ts";
import { codesAllowed, defaultRegulated, isForeignAdversary, listingBlock, needsNicotineWarning, parseRegulated } from "../backend/compliance/rules.ts";
import { parseInventorySheet } from "../backend/inventory/sheet.ts";
import { buildImageLibrary } from "../backend/inventory/images.ts";
import { planSync } from "../backend/inventory/plan.ts";
import { priceCart } from "../backend/orders/cart.ts";
import { applyPromotions } from "../backend/promotions/engine.ts";
import { DEFAULT_SETTINGS, readComplianceSettings } from "../backend/settings/store.ts";

const PNG = "data:image/png;base64," + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString("base64");

test("vapes are listable only when FDA-authorized and not made in a foreign-adversary country", () => {
  const vape = { regulated: "ends", fdaAuthorized: true, madeIn: "USA" };
  assert.equal(listingBlock(vape), null);
  assert.match(listingBlock({ ...vape, fdaAuthorized: null }), /FDA-authorized/);
  assert.match(listingBlock({ ...vape, fdaAuthorized: false }), /FDA-authorized/);
  assert.match(listingBlock({ ...vape, madeIn: null }), /Country of manufacture is missing/);
  assert.match(listingBlock({ ...vape, madeIn: "Shenzhen, China" }), /SB 2024/);
  for (const country of ["PRC", "Hong Kong", "Russia", "north korea"]) assert.ok(isForeignAdversary(country), country);
  assert.ok(!isForeignAdversary("Malaysia"));
  assert.equal(listingBlock({ regulated: "tobacco", fdaAuthorized: null, madeIn: "China" }), null, "the China ban is for e-cigarettes");
});

test("product types come from the sheet or the category, and drive the nicotine warning", () => {
  assert.equal(parseRegulated("E-Cig"), "ends");
  assert.equal(parseRegulated("Shisha"), "tobacco");
  assert.equal(parseRegulated("Delta 9"), "hemp");
  assert.equal(parseRegulated("glass"), "none");
  assert.equal(parseRegulated("snacks"), null);
  assert.equal(defaultRegulated("refills"), "ends");
  assert.equal(defaultRegulated("premium-cigars"), "tobacco");
  assert.ok(needsNicotineWarning("ends", "vapes"));
  assert.ok(needsNicotineWarning("tobacco", "glass-hookah"), "shisha");
  assert.ok(!needsNicotineWarning("tobacco", "premium-cigars"), "premium cigars are outside FDA rules since April 2026");
});

test("an import keeps non-compliant vapes off the site, with the reason", () => {
  const header = ["SKU", "Name", "Category", "Price", "Status", "Type", "FDA authorized", "Made in"];
  const parsed = parseInventorySheet([
    header,
    ["GB", "Geek Bar Pulse", "Vapes", 25, "Active", "", "No", "China"],
    ["NJ", "NJOY Ace Tobacco", "Vapes", 15, "Active", "", "Yes", "USA"],
    ["AF", "Al Fakher Two Apple", "Glass", 20, "Active", "Shisha", "", ""],
    ["BAD", "Thing", "Vapes", 5, "Active", "", "maybe", ""],
  ]);
  assert.deepEqual(parsed.issues.filter((issue) => issue.level === "error").map((issue) => issue.column), ["FDA authorized"]);
  const plan = planSync([], parsed.rows, buildImageLibrary([], []), { fullSync: true });
  const bySku = Object.fromEntries(plan.writes.map((write) => [write.sku, write]));
  assert.deepEqual([bySku.GB.status, bySku.GB.regulated], ["hidden", "ends"]);
  assert.match(bySku.GB.complianceNote, /FDA-authorized/);
  assert.deepEqual([bySku.NJ.status, bySku.NJ.complianceNote], ["active", null]);
  assert.deepEqual([bySku.AF.status, bySku.AF.regulated], ["active", "tobacco"]);
  assert.ok(plan.issues.some((issue) => issue.sku === "GB" && /Kept off the website/.test(issue.message)));
});

test("in-store-only and hidden types can't be ordered online", () => {
  const products = [
    { sku: "V", categoryId: "vapes", regulated: "ends", name: "NJOY", brand: "NJOY", image: null, priceCents: 1500, status: "active", available: 5 },
    { sku: "C", categoryId: "premium-cigars", regulated: "tobacco", name: "Cigar", brand: null, image: null, priceCents: 900, status: "active", available: 5 },
  ];
  const cart = priceCart([{ sku: "V", quantity: 1 }, { sku: "C", quantity: 1 }], products, 825, { onlineModes: DEFAULT_SETTINGS.compliance.onlineModes });
  assert.deepEqual(cart.problems.map((problem) => [problem.sku, problem.message]), [["V", "Available in the shop only: it can't be ordered online."]]);
  assert.deepEqual(cart.lines.map((line) => line.sku), ["C"]);
});

test("no free tobacco or vapes, and no promo codes on delivered tobacco or vapes", () => {
  const promo = (fields) => ({ id: 1, name: "Deal", percent: null, amountCents: null, quantity: null, getQuantity: null, appliesTo: "all", targets: [], code: null, minSubtotalCents: null, startsAt: null, endsAt: null, active: true, ...fields });
  const cigars = { sku: "C", categoryId: "premium-cigars", brand: null, unitPriceCents: 1000, quantity: 2, regulated: "tobacco" };
  const tray = { sku: "T", categoryId: "daily-essentials", brand: null, unitPriceCents: 1000, quantity: 2, regulated: "none" };
  const bogo = promo({ type: "buy_get", quantity: 1, getQuantity: 1, percent: 100 });
  assert.equal(applyPromotions([cigars], [bogo], null).discountCents, 0, "free cigar blocked");
  assert.equal(applyPromotions([tray], [bogo], null).discountCents, 1000, "free tray allowed");
  assert.equal(applyPromotions([cigars], [promo({ type: "buy_get", quantity: 1, getQuantity: 1, percent: 50 })], null).discountCents, 500, "a discount is fine");

  const code = promo({ type: "percent_off", percent: 10, code: "SAVE10" });
  assert.equal(applyPromotions([cigars], [code], "SAVE10", new Date(), { fulfillment: "pickup" }).discountCents, 200);
  assert.equal(applyPromotions([cigars], [code], "SAVE10", new Date(), { fulfillment: "delivery" }).discountCents, 0);
  assert.equal(applyPromotions([tray], [code], "SAVE10", new Date(), { fulfillment: "delivery" }).discountCents, 200);
  assert.ok(codesAllowed("kratom", "delivery"));
});

test("hand-over records need the ID check, and a signature for deliveries and vape orders", () => {
  const base = { idType: "drivers_license", ageConfirmed: true, nameMatches: true, checkedBy: "Ana" };
  assert.deepEqual(readHandover(base, false).handover, { ...base, signerName: null });
  assert.throws(() => readHandover({ ...base, ageConfirmed: false }, false), /old enough/);
  assert.throws(() => readHandover({ ...base, nameMatches: false }, false), /name on the ID/);
  assert.throws(() => readHandover({ ...base, idType: "library_card" }, false), /type of photo ID/);
  assert.throws(() => readHandover({ ...base, checkedBy: "" }, false), /your name/);
  assert.throws(() => readHandover(base, true), /name of the adult/);
  assert.throws(() => readHandover({ ...base, signerName: "Sam" }, true), /signature/);
  const signed = readHandover({ ...base, signerName: "Sam", signature: PNG }, true);
  assert.equal(signed.handover.signerName, "Sam");
  assert.equal(signed.signature.length, 11);
  assert.equal(decodeSignature("data:image/png;base64,aGVsbG8="), null, "not a PNG");
});

test("age from a date of birth, in Austin time", () => {
  const now = new Date("2026-12-06T05:00:00Z"); // Dec 5, 11pm in Austin
  assert.equal(ageFromBirthDate(2005, 12, 5, now), 21);
  assert.equal(ageFromBirthDate(2005, 12, 6, now), 20, "birthday is tomorrow in Austin");
  assert.equal(ageFromBirthDate(1990, 2, 30, now), null);
  assert.equal(ageFromBirthDate(2030, 1, 1, now), null);
});

test("vapes can't be switched to online sale without age verification", () => {
  const current = DEFAULT_SETTINGS.compliance;
  assert.match(readComplianceSettings({ onlineModes: { ends: "sell" }, deliverySellerStatementFiled: true }, current).errors.ends, /age\/ID verification/);
  const { value } = readComplianceSettings({ onlineModes: { hemp: "in_store", kratom: "hidden" } }, current);
  assert.deepEqual(value.onlineModes, { ends: "in_store", tobacco: "sell", hemp: "in_store", kratom: "hidden" });
});
