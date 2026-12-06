import assert from "node:assert/strict";
import test from "node:test";
import { checkDeliveryAddress } from "../backend/delivery/check.ts";
import { distanceMiles, readDeliveryAddress } from "../backend/delivery/geo.ts";
import { priceCart } from "../backend/orders/cart.ts";
import { applyPromotions } from "../backend/promotions/engine.ts";
import { DEFAULT_SETTINGS, readDeliverySettings } from "../backend/settings/store.ts";

const shop = { lat: DEFAULT_SETTINGS.delivery.shopLatitude, lng: DEFAULT_SETTINGS.delivery.shopLongitude };
const delivery = { ...DEFAULT_SETTINGS.delivery, enabled: true };

/** A fake US Census geocoder answering with fixed coordinates (or no match). */
const geocoder = (coordinates) => async (url) => {
  const requested = new URL(url);
  assert.equal(requested.hostname, "geocoding.geo.census.gov");
  const matches = coordinates ? [{ matchedAddress: "MATCHED, AUSTIN, TX", coordinates: { x: coordinates.lng, y: coordinates.lat } }] : [];
  return Response.json({ result: { addressMatches: matches } });
};
const address = { line1: "123 Main St", line2: null, city: "Austin", state: "TX", zip: "78753" };

test("distances are straight-line miles from the shop", () => {
  // The Texas Capitol is about 6.9 miles from 10014 N Lamar Blvd.
  assert.equal(distanceMiles(shop, { lat: 30.276442, lng: -97.739754 }).toFixed(1), "6.9");
  assert.equal(distanceMiles(shop, shop), 0);
});

test("delivery addresses are validated and must be in Texas", () => {
  assert.deepEqual(readDeliveryAddress({ line1: " 123  Main St ", city: "Austin", zip: "78753-1234" }).address, { ...address, zip: "78753" });
  assert.deepEqual(Object.keys(readDeliveryAddress({ line1: "Main", city: "", state: "CA", zip: "123" }).errors).sort(), ["city", "line1", "state", "zip"]);
});

test("addresses inside the radius are accepted; outside, unknown or failed lookups are refused", async () => {
  const near = await checkDeliveryAddress(delivery, address, geocoder({ lat: 30.39, lng: -97.70 }));
  assert.equal(near.ok, true);
  assert.ok(near.distanceMiles < 2);

  const far = await checkDeliveryAddress(delivery, address, geocoder({ lat: 30.276442, lng: -97.739754 }));
  assert.equal(far.reason, "too_far");
  assert.match(far.message, /6\.9 miles away\. We deliver within 5 miles/);

  assert.equal((await checkDeliveryAddress(delivery, address, geocoder(null))).reason, "not_found");
  assert.equal((await checkDeliveryAddress(delivery, address, async () => { throw new Error("down"); })).reason, "unavailable");
  assert.equal((await checkDeliveryAddress(DEFAULT_SETTINGS.delivery, address, geocoder(shop))).reason, "disabled");
});

const products = [
  { sku: "VAPE", categoryId: "vapes", name: "Geek Bar", brand: "Geek Bar", image: null, priceCents: 2500, status: "active", available: 10 },
  { sku: "TRAY", categoryId: "daily-essentials", name: "Rolling Tray", brand: null, image: null, priceCents: 1000, status: "active", available: 10 },
];
const deliveryPricing = { categories: ["daily-essentials"], minimumCents: 2000, feeCents: 499, freeOverCents: 5000 };

test("delivery: pickup-only items are flagged, the minimum is enforced, and the fee is taxed", () => {
  const blocked = priceCart([{ sku: "VAPE", quantity: 1 }, { sku: "TRAY", quantity: 1 }], products, 825, { delivery: deliveryPricing });
  assert.deepEqual(blocked.problems.map((problem) => [problem.sku, problem.message]), [["VAPE", "Pickup only: this item can't be delivered."]]);
  assert.match(blocked.blockers[0], /at least \$20\.00 of items\. Add \$10\.00 more/);

  const ok = priceCart([{ sku: "TRAY", quantity: 3 }], products, 825, { delivery: deliveryPricing });
  assert.deepEqual([ok.subtotalCents, ok.deliveryFeeCents, ok.taxCents, ok.totalCents, ok.fulfillment], [3000, 499, 289, 3788, "delivery"]);

  const free = priceCart([{ sku: "TRAY", quantity: 5 }], products, 825, { delivery: deliveryPricing });
  assert.equal(free.deliveryFeeCents, 0);
});

test("discounts come off before the delivery minimum, free-delivery threshold and tax", () => {
  const promotions = [{ id: 1, name: "Tray sale", type: "percent_off", percent: 50, amountCents: null, quantity: null, getQuantity: null, appliesTo: "all", targets: [], code: null, minSubtotalCents: null, startsAt: null, endsAt: null, active: true }];
  const cart = priceCart([{ sku: "TRAY", quantity: 6 }], products, 825, {
    delivery: deliveryPricing,
    promotions: (lines) => applyPromotions(lines, promotions, null),
  });
  // $60 - 50% = $30: above the $20 minimum, below $50 free delivery.
  assert.deepEqual([cart.discountCents, cart.deliveryFeeCents, cart.taxCents, cart.totalCents], [3000, 499, 289, 3788]);
  assert.deepEqual(cart.discounts.map((discount) => discount.name), ["Tray sale"]);
});

test("delivery settings are validated from the admin form", () => {
  const { value } = readDeliverySettings({ enabled: true, radiusMiles: "5", fee: "$4.99", freeOver: "", minimum: "20", categories: ["glass-hookah", "nope"], note: " Daily 11-9 " }, DEFAULT_SETTINGS.delivery);
  assert.deepEqual([value.enabled, value.feeCents, value.freeOverCents, value.minimumCents, value.categories, value.note], [true, 499, null, 2000, ["glass-hookah"], "Daily 11-9"]);
  assert.ok(readDeliverySettings({ radiusMiles: "0", fee: "x", minimum: "" }, DEFAULT_SETTINGS.delivery).errors.radiusMiles);
});
