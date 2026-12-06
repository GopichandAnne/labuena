import assert from "node:assert/strict";
import test from "node:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../backend/db/schema.ts";
import { listCatalogProducts } from "../backend/catalog/products.ts";
import { priceCart, readCartItems, salesTax } from "../backend/orders/cart.ts";
import { newOrderNumber, newOrderToken } from "../backend/orders/codes.ts";
import { normalizeUsPhone, readCustomer } from "../backend/orders/customer.ts";
import {
  OutOfStockError,
  TransitionError,
  applyStaffAction,
  cancelUnpaidOrder,
  createOrder,
  expireUnpaidOrders,
  getOrderByToken,
  loadOrderableProducts,
  recordPayment,
} from "../backend/orders/store.ts";
import { TestD1 } from "./support/d1.mjs";

const customer = { name: "Sam Rivera", phone: "(512) 555-0134", email: null, notes: null, birthDate: "1990-04-12", smsOptIn: false };

async function shop() {
  const d1 = await TestD1.create();
  d1.db.exec(`INSERT INTO products (sku, name, category_id, price_cents, stock, status) VALUES
    ('MINT', 'Geek Bar Mint', 'vapes', 2499, 3, 'active'),
    ('PIPE', 'Glass Pipe', 'glass-hookah', 1500, NULL, 'active'),
    ('CALL', 'Big Hookah', 'glass-hookah', NULL, 5, 'active'),
    ('GONE', 'Old Thing', 'vapes', 100, 9, 'hidden')`);
  return { d1, db: drizzle(d1, { schema }) };
}

async function order(db, items, paymentMethod = "pickup") {
  const products = await loadOrderableProducts(db, items.map((item) => item.sku));
  const cart = priceCart(items, products, 825);
  assert.deepEqual(cart.problems, []);
  return createOrder(db, { cart, customer, paymentMethod, expiresAt: paymentMethod === "card" ? new Date(Date.now() + 30 * 60_000) : null });
}

const stockOf = async (db, sku) => (await listCatalogProducts(db)).find((product) => product.id === sku)?.stock;

test("carts are validated, merged and capped", () => {
  assert.deepEqual(readCartItems([{ sku: "A", quantity: 2 }, { sku: "A", quantity: 30 }, { sku: "B", quantity: 1 }]), [
    { sku: "A", quantity: 20 }, { sku: "B", quantity: 1 },
  ]);
  for (const bad of [null, [], [{ sku: "A", quantity: 0 }], [{ sku: "A", quantity: 1.5 }], [{ sku: 5, quantity: 1 }]]) {
    assert.throws(() => readCartItems(bad));
  }
});

test("prices come from the database, with Texas sales tax, and problems are reported not hidden", async () => {
  const { db } = await shop();
  const items = [{ sku: "MINT", quantity: 2 }, { sku: "PIPE", quantity: 1 }, { sku: "CALL", quantity: 1 }, { sku: "GONE", quantity: 1 }, { sku: "NOPE", quantity: 1 }];
  const cart = priceCart(items, await loadOrderableProducts(db, items.map((item) => item.sku)), 825);
  assert.deepEqual(cart.lines.map(({ sku, lineTotalCents }) => [sku, lineTotalCents]), [["MINT", 4998], ["PIPE", 1500]]);
  assert.equal(cart.subtotalCents, 6498);
  assert.equal(cart.taxCents, 536); // 8.25% of $64.98 = $5.36
  assert.equal(cart.totalCents, 7034);
  assert.deepEqual(cart.problems.map((problem) => problem.sku), ["CALL", "GONE", "NOPE"]);
  assert.equal(salesTax(1, 825), 0);
  assert.equal(salesTax(1000, 825), 83);
});

test("customer details are checked and the phone number tidied", () => {
  assert.equal(normalizeUsPhone("+1 512.568.7868"), "(512) 568-7868");
  assert.equal(normalizeUsPhone("568-7868"), null);
  const ok = readCustomer({ name: "  Sam  Rivera ", phone: "5125550134", email: "", birthDate: "1990-04-12", ageConfirmed: true });
  assert.deepEqual(ok.customer, { name: "Sam Rivera", phone: "(512) 555-0134", email: null, notes: null, birthDate: "1990-04-12", smsOptIn: false });
  const bad = readCustomer({ name: "S", phone: "123", email: "nope", ageConfirmed: false });
  assert.deepEqual(Object.keys(bad.errors).sort(), ["ageConfirmed", "birthDate", "email", "name", "phone"]);
  // Every order needs a date of birth showing 21+, whatever is in the cart.
  const now = new Date("2026-12-06T18:00:00Z");
  const born = (birthDate) => readCustomer({ name: "Sam Rivera", phone: "5125550134", birthDate, ageConfirmed: true }, now).errors.birthDate;
  assert.equal(born("2005-12-06"), undefined, "21 today");
  assert.match(born("2005-12-07"), /21 or older/);
  assert.match(born("1990-02-30"), /date of birth/);
  assert.match(born(""), /date of birth/);
});

test("placing an order reserves stock until it's picked up or cancelled", async () => {
  const { d1, db } = await shop();
  assert.equal(await stockOf(db, "MINT"), 3);
  const first = await order(db, [{ sku: "MINT", quantity: 2 }, { sku: "PIPE", quantity: 4 }]);
  assert.match(first.number, /^LB-[2-9A-HJ-NP-Z]{6}$/);
  assert.equal(first.status, "placed");
  assert.equal(await stockOf(db, "MINT"), 1);

  // Pickup needs an ID check, then takes the units off stock for good.
  await assert.rejects(applyStaffAction(db, first.id, "picked_up"), TransitionError);
  await applyStaffAction(db, first.id, "ready");
  const done = await applyStaffAction(db, first.id, "picked_up", { handover: { idType: "drivers_license", ageConfirmed: true, nameMatches: true, checkedBy: "Test Staff", signerName: null, signatureKey: null, at: "2026-12-06T00:00:00Z" } });
  assert.equal(done.status, "picked_up");
  assert.equal(done.paymentStatus, "paid");
  assert.equal(await stockOf(db, "MINT"), 1);
  assert.equal(d1.db.prepare("SELECT stock FROM products WHERE sku = 'MINT'").get().stock, 1); // on hand: 3 - 2 picked up
  await assert.rejects(applyStaffAction(db, first.id, "picked_up", { handover: { idType: "drivers_license", ageConfirmed: true, nameMatches: true, checkedBy: "Test Staff", signerName: null, signatureKey: null, at: "2026-12-06T00:00:00Z" } }), /picked up/);

  // Cancelling releases the reservation.
  const second = await order(db, [{ sku: "MINT", quantity: 1 }]);
  assert.equal(await stockOf(db, "MINT"), 0);
  await applyStaffAction(db, second.id, "cancel", { reason: "Customer called" });
  assert.equal(await stockOf(db, "MINT"), 1);
});

test("the database refuses to oversell, even if two checkouts race for the last unit", async () => {
  const { db } = await shop();
  const products = await loadOrderableProducts(db, ["MINT"]);
  const cart = priceCart([{ sku: "MINT", quantity: 2 }], products, 825);
  // Both carts were priced while 3 were available; only one can win.
  await createOrder(db, { cart, customer, paymentMethod: "pickup", expiresAt: null });
  await assert.rejects(createOrder(db, { cart, customer, paymentMethod: "pickup", expiresAt: null }), OutOfStockError);
  assert.equal(await stockOf(db, "MINT"), 1);
  assert.equal((await db.select().from(schema.orders)).length, 1, "the losing order must not be half-created");
});

test("card orders wait for payment, expire if unpaid, and late payments are flagged for refund", async () => {
  const { db } = await shop();
  const paid = await order(db, [{ sku: "MINT", quantity: 1 }], "card");
  assert.equal(paid.status, "pending_payment");
  assert.equal(await recordPayment(db, paid.id, "60123"), true);
  assert.equal(await recordPayment(db, paid.id, "60123"), false, "recording twice changes nothing");
  const placed = await getOrderByToken(db, paid.token);
  assert.deepEqual([placed.status, placed.paymentStatus, placed.transactionId, placed.items.length], ["placed", "paid", "60123", 1]);

  const abandoned = await order(db, [{ sku: "MINT", quantity: 1 }], "card");
  assert.deepEqual(await expireUnpaidOrders(db, new Date(Date.now() + 10 * 60_000)), []);
  assert.deepEqual((await expireUnpaidOrders(db, new Date(Date.now() + 31 * 60_000))).map((o) => o.id), [abandoned.id]);
  assert.equal(await stockOf(db, "MINT"), 2);
  assert.equal(await recordPayment(db, abandoned.id, "60999"), true);
  const late = await getOrderByToken(db, abandoned.token);
  assert.deepEqual([late.status, late.paymentStatus], ["cancelled", "refund_due"]);
  await applyStaffAction(db, abandoned.id, "refunded");
  assert.equal((await getOrderByToken(db, abandoned.token)).paymentStatus, "refunded");

  const backedOut = await order(db, [{ sku: "MINT", quantity: 1 }], "card");
  assert.equal(await cancelUnpaidOrder(db, backedOut.token), true);
  assert.equal(await cancelUnpaidOrder(db, paid.token), false, "a paid order can't be cancelled by the customer");
});

test("cancelling a paid order flags it for a refund", async () => {
  const { db } = await shop();
  const paid = await order(db, [{ sku: "PIPE", quantity: 1 }], "card");
  await recordPayment(db, paid.id, "70001");
  const cancelled = await applyStaffAction(db, paid.id, "cancel");
  assert.deepEqual([cancelled.status, cancelled.paymentStatus], ["cancelled", "refund_due"]);
});

test("order numbers and tokens look right and don't repeat", () => {
  const numbers = new Set(Array.from({ length: 2000 }, newOrderNumber));
  assert.equal(numbers.size, 2000);
  assert.match(newOrderToken(), /^[A-Za-z0-9_-]{32}$/);
});
