// Runs the built Worker (dist/server) against an in-memory D1 and R2, so these
// tests cover routing, server rendering and the admin API together.
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../backend/db/schema.ts";
import { buildImageLibrary } from "../backend/inventory/images.ts";
import { planSync } from "../backend/inventory/plan.ts";
import { parseInventorySheet } from "../backend/inventory/sheet.ts";
import { applySyncPlan, loadProductRecords } from "../backend/inventory/store.ts";
import { setTestEnv } from "./support/cloudflare-workers.mjs";
import { TestD1 } from "./support/d1.mjs";
import { TestR2 } from "./support/r2.mjs";

const ORIGIN = "http://localhost";
const PASSWORD = "correct horse battery staple";

async function setUp({ products = true } = {}) {
  const d1 = await TestD1.create();
  const env = {
    DB: d1,
    MEDIA: new TestR2(),
    ADMIN_PASSWORD: PASSWORD,
    ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) },
  };
  setTestEnv(env);
  if (products) {
    const db = drizzle(d1, { schema });
    const { rows } = parseInventorySheet([
      ["SKU", "Name", "Category", "Brand", "Price", "Stock", "Image"],
      ["GB-1", "Geek Bar Pulse · Miami Mint", "Accessories", "Geek Bar", 24.99, 2, "https://cdn.example.com/mint.jpg"],
      ["CIG-1", "Bobalu Sun Grown", "Premium cigars", "Bobalu", 7.95, 0, "bobalu-sun-grown-cigar.webp"],
      ["HID-1", "Hidden thing", "Vapes", null, 1, 1, null],
    ]);
    rows[2].status = "hidden";
    const plan = planSync(await loadProductRecords(db), rows, buildImageLibrary([], ["bobalu-sun-grown-cigar.webp"]), { fullSync: true });
    await applySyncPlan(db, plan, "seed.xlsx");
  }
  return env;
}

async function fetchWorker(path, init = {}) {
  const { default: worker } = await import("../dist/server/index.js");
  const { env } = await import("./support/cloudflare-workers.mjs");
  return worker.fetch(new Request(new URL(path, ORIGIN), init), env, { waitUntil() {}, passThroughOnException() {} });
}

/** A visitor who has confirmed they're 21+. Pass `{ cookie: "" }` for a first visit. */
async function render(path, { cookie = "age_ok=21" } = {}) {
  const response = await fetchWorker(path, { headers: { accept: "text/html", cookie } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  return response.text();
}

async function signIn() {
  const response = await fetchWorker("/api/admin/login", {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password: PASSWORD }),
  });
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), `${ORIGIN}/admin/orders`);
  const cookie = response.headers.get("set-cookie");
  assert.match(cookie, /^admin_session=v1\.\d+\./);
  assert.match(cookie, /HttpOnly; SameSite=Strict/);
  return cookie.split(";")[0];
}

test("the homepage links to the catalog", async () => {
  await setUp();
  const html = await render("/");
  assert.match(html, /La Buena Smoke &amp; Vape/);
  assert.match(html, /href="\/catalog\/?"/);
});

test("the catalog lists active products from the database with prices, photos and stock", async () => {
  await setUp();
  const html = await render("/catalog");
  assert.match(html, /All categories/);
  assert.match(html, /Geek Bar Pulse · Miami Mint/);
  assert.match(html, /\$24\.99/);
  assert.match(html, /Only 2 left/);
  assert.match(html, /src="https:\/\/cdn\.example\.com\/mint\.jpg"/);
  assert.match(html, /src="\/images\/catalog\/bobalu-sun-grown-cigar\.webp"/);
  assert.match(html, /Sold out/);
  assert.doesNotMatch(html, /Hidden thing/);
});

test("the catalog still renders when the database is empty or not migrated", async () => {
  await setUp({ products: false });
  assert.match(await render("/catalog"), /Products aren’t listed online yet/);
  setTestEnv({ DB: await TestD1.create({ migrate: false }), ASSETS: { fetch: async () => new Response(null, { status: 404 }) } });
  assert.match(await render("/catalog"), /Products aren’t listed online yet/);
});

test("admin pages and APIs require signing in", async () => {
  await setUp();
  const page = await fetchWorker("/admin/inventory", { headers: { accept: "text/html" } });
  assert.ok([302, 303, 307].includes(page.status));
  assert.match(page.headers.get("location"), /\/admin\/login$/);
  assert.equal((await fetchWorker("/api/admin/inventory")).status, 401);
  assert.equal((await fetchWorker("/api/admin/photos")).status, 401);
  assert.match(await render("/admin/login"), /Shop admin/);

  const wrong = await fetchWorker("/api/admin/login", {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password: "nope" }),
  });
  assert.equal(wrong.headers.get("location"), `${ORIGIN}/admin/login?error=password`);
  assert.equal(wrong.headers.get("set-cookie"), null);

  const forged = await fetchWorker("/api/admin/inventory", { headers: { cookie: "admin_session=v1.99999999999.forged" } });
  assert.equal(forged.status, 401);
});

test("signing in fails safely when no password is configured", async () => {
  const env = await setUp();
  setTestEnv({ ...env, ADMIN_PASSWORD: "short" });
  const response = await fetchWorker("/api/admin/login", {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password: "short" }),
  });
  assert.equal(response.headers.get("location"), `${ORIGIN}/admin/login?error=setup`);
});

test("a signed-in admin can preview and apply a sheet, and the catalog updates", async () => {
  await setUp();
  const cookie = await signIn();
  const headers = { cookie, origin: ORIGIN, "content-type": "application/json" };
  const sheet = {
    fileName: "december.xlsx",
    fullSync: true,
    cells: [["SKU", "Name", "Category", "Price", "Stock"], ["gb-1", "Geek Bar Pulse · Miami Mint", "Vapes", 19.99, 10], ["NEW-1", "Glass Ashtray", "Accessories", 9, 4]],
  };

  const preview = await (await fetchWorker("/api/admin/inventory/preview", { method: "POST", headers, body: JSON.stringify(sheet) })).json();
  assert.equal(preview.canApply, true);
  assert.deepEqual(preview.counts, { rows: 2, added: 1, updated: 1, unchanged: 0, hidden: 1, withoutPhoto: 1, errors: 0, warnings: 0 });
  assert.deepEqual(preview.hidden, [{ sku: "CIG-1", name: "Bobalu Sun Grown" }]);
  assert.doesNotMatch(await render("/catalog"), /Glass Ashtray/, "preview must not write");

  const applied = await fetchWorker("/api/admin/inventory/apply", { method: "POST", headers, body: JSON.stringify(sheet) });
  assert.deepEqual(await applied.json(), { added: 1, updated: 1, hidden: 1, unchanged: 0 });
  const html = await render("/catalog");
  assert.match(html, /Glass Ashtray/);
  assert.match(html, /\$19\.99/);
  assert.doesNotMatch(html, /Bobalu Sun Grown/);

  const inventory = await (await fetchWorker("/api/admin/inventory", { headers: { cookie } })).json();
  assert.equal(inventory.products.length, 4);
  assert.equal(inventory.syncs[0].fileName, "december.xlsx");
});

test("a sheet with errors is refused, and cross-site writes are refused", async () => {
  await setUp();
  const cookie = await signIn();
  const bad = { fileName: "bad.csv", fullSync: false, cells: [["SKU", "Name", "Category"], ["X", "Thing", "Furniture"]] };
  const refused = await fetchWorker("/api/admin/inventory/apply", {
    method: "POST",
    headers: { cookie, origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify(bad),
  });
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /1 problem/);

  const crossSite = await fetchWorker("/api/admin/inventory/apply", {
    method: "POST",
    headers: { cookie, origin: "https://evil.example", "content-type": "application/json" },
    body: JSON.stringify(bad),
  });
  assert.equal(crossSite.status, 403);

  const malformed = await fetchWorker("/api/admin/inventory/preview", {
    method: "POST",
    headers: { cookie, origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ cells: [[{ evil: true }]] }),
  });
  assert.equal(malformed.status, 400);
});

test("an uploaded photo named after a SKU is linked to that product and served from /media", async () => {
  await setUp();
  const cookie = await signIn();
  const form = new FormData();
  form.append("file", new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0])], "HID-1.png"));
  const upload = await fetchWorker("/api/admin/photos", { method: "POST", headers: { cookie, origin: ORIGIN }, body: form });
  assert.equal(upload.status, 201);
  assert.equal((await upload.json()).photo.url, "/media/catalog/hid-1.png");

  const relink = await fetchWorker("/api/admin/inventory/relink", { method: "POST", headers: { cookie, origin: ORIGIN } });
  assert.deepEqual(await relink.json(), { relinked: 1 });

  const media = await fetchWorker("/media/catalog/hid-1.png");
  assert.equal(media.status, 200);
  assert.equal(media.headers.get("content-type"), "image/png");
});

test("every sample product photo exists in public/", async () => {
  const products = JSON.parse(await readFile(new URL("../backend/db/sample-products.json", import.meta.url), "utf8"));
  assert.equal(new Set(products.map(({ id }) => id)).size, products.length);
  for (const { image } of products) {
    assert.match(image, /^\/images\/catalog\//);
    await access(new URL(`../public${image}`, import.meta.url));
  }
});

test("shop pages are behind the 21+ gate until the visitor confirms", async () => {
  await setUp();
  for (const path of ["/", "/catalog"]) {
    const html = await render(path, { cookie: "" });
    assert.match(html, /You must be 21 or older/, path);
    assert.match(html, /<div class="age-gated" inert="">/, path);
    assert.doesNotMatch(await render(path), /You must be 21 or older/, path);
  }
  // The page is still there underneath, for search engines.
  assert.match(await render("/catalog", { cookie: "" }), /Geek Bar Pulse · Miami Mint/);
  // Admin and the restricted page are never gated.
  assert.doesNotMatch(await render("/admin/login", { cookie: "" }), /You must be 21 or older/);
  const restricted = await render("/age-restricted", { cookie: "" });
  assert.match(restricted, /Sorry, you must be 21 or older/);
  assert.doesNotMatch(restricted, /You must be 21 or older/);
});

test("answering the age gate", async () => {
  await setUp();
  const answer = (born, next) => {
    const [year, month, day] = born.split("-");
    return fetchWorker("/api/age", { method: "POST", body: new URLSearchParams({ year, month, day, next }) });
  };

  const yes = await answer("1990-04-12", "/catalog?q=mint");
  assert.equal(yes.status, 303);
  assert.equal(yes.headers.get("location"), `${ORIGIN}/catalog?q=mint`);
  assert.match(yes.headers.get("set-cookie"), /^age_ok=21; Path=\/; Max-Age=2592000; HttpOnly; SameSite=Lax$/);

  assert.equal((await answer("1990-04-12", "https://evil.example/")).headers.get("location"), `${ORIGIN}/`);
  // An impossible date goes back to the gate.
  assert.equal((await answer("1990-02-30", "/catalog")).headers.get("location"), `${ORIGIN}/catalog?age=invalid`);

  const teen = new Date();
  const no = await answer(`${teen.getFullYear() - 19}-01-01`, "/catalog");
  assert.equal(no.headers.get("location"), `${ORIGIN}/age-restricted`);
  assert.equal(no.headers.get("set-cookie"), null);
});

const json = (body) => ({ method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify(body) });
const pickupDetails = { name: "Sam Rivera", phone: "512 555 0134", email: "", birthDate: "1990-04-12", ageConfirmed: true };

test("checkout: quote, place a pay-at-pickup order, view it, and staff hand it over", async () => {
  await setUp();
  const quote = await (await fetchWorker("/api/checkout/quote", json({ items: [{ sku: "GB-1", quantity: 2 }] }))).json();
  assert.deepEqual(quote.paymentMethods, ["pickup"], "card payments stay off until Authorize.net keys are set");
  assert.equal(quote.cart.totalCents, 5410);

  // Asking for more than is available is refused before anything is created.
  const tooMany = await fetchWorker("/api/orders", json({ items: [{ sku: "GB-1", quantity: 3 }], paymentMethod: "pickup", customer: pickupDetails }));
  assert.equal(tooMany.status, 409);

  const missingAge = await fetchWorker("/api/orders", json({ items: [{ sku: "GB-1", quantity: 1 }], paymentMethod: "pickup", customer: { ...pickupDetails, ageConfirmed: false } }));
  assert.equal(missingAge.status, 400);
  assert.ok((await missingAge.json()).fieldErrors.ageConfirmed);

  const placed = await fetchWorker("/api/orders", json({ items: [{ sku: "GB-1", quantity: 2 }], paymentMethod: "pickup", customer: pickupDetails, expectedTotalCents: 5410 }));
  assert.equal(placed.status, 201);
  const { orderUrl } = await placed.json();
  assert.match(orderUrl, /^\/orders\/[A-Za-z0-9_-]{32}$/);

  // The reserved units disappear from the catalog.
  assert.match(await render("/catalog"), /Sold out/);
  const page = await render(orderUrl);
  assert.match(page, /Order received/);
  assert.match(page, /LB-[2-9A-Z]{6}/);
  assert.match(page, /\(512\) \*\*\*-0134/, "the phone number is masked on the customer page");

  const status = await (await fetchWorker(`/api${orderUrl}`)).json();
  assert.equal(status.order.status, "placed");
  assert.equal(status.order.customerPhone, "(512) ***-0134");

  const cookie = await signIn();
  const { orders } = await (await fetchWorker("/api/admin/orders", { headers: { cookie } })).json();
  assert.equal(orders.length, 1);
  assert.equal(orders[0].customerPhone, "(512) 555-0134");
  const act = (body) => fetchWorker(`/api/admin/orders/${orders[0].id}`, { method: "POST", headers: { cookie, origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify(body) });

  assert.equal((await act({ action: "ready" })).status, 200);
  assert.match(await render(orderUrl), /Ready for pickup/);
  const noId = await act({ action: "picked_up" });
  assert.equal(noId.status, 409);
  assert.match((await noId.json()).error, /photo ID/);
  const done = await (await act({ action: "picked_up", handover: { idType: "drivers_license", ageConfirmed: true, nameMatches: true, checkedBy: "Sam (staff)" } })).json();
  assert.deepEqual([done.order.status, done.order.paymentStatus], ["picked_up", "paid"]);
  assert.equal((await act({ action: "ready" })).status, 409, "a picked-up order can't go back");
  assert.equal((await fetchWorker("/api/admin/orders")).status, 401);
});

test("checkout pages are behind the age gate, and ordering is protected", async () => {
  await setUp();
  assert.match(await render("/checkout", { cookie: "" }), /You must be 21 or older/);
  assert.match(await render("/checkout"), /Checkout/);
  assert.equal((await fetchWorker("/orders/not-a-real-token", { headers: { accept: "text/html", cookie: "age_ok=21" } })).status, 404);

  const crossSite = await fetchWorker("/api/orders", { ...json({}), headers: { origin: "https://evil.example", "content-type": "application/json" } });
  assert.equal(crossSite.status, 403);

  const { env } = await import("./support/cloudflare-workers.mjs");
  env.ORDER_LIMITER = { limit: async () => ({ success: false }) };
  const limited = await fetchWorker("/api/orders", json({ items: [{ sku: "GB-1", quantity: 1 }], paymentMethod: "pickup", customer: pickupDetails }));
  assert.equal(limited.status, 429);
});

test("card checkout is offered once Authorize.net is configured, and unsigned webhooks are refused", async () => {
  const env = await setUp();
  setTestEnv({ ...env, AUTHNET_API_LOGIN_ID: "login", AUTHNET_TRANSACTION_KEY: "key", PAY_AT_PICKUP: "false" });
  const quote = await (await fetchWorker("/api/checkout/quote", json({ items: [{ sku: "GB-1", quantity: 1 }] }))).json();
  assert.deepEqual(quote.paymentMethods, ["card"]);
  const pickup = await fetchWorker("/api/orders", json({ items: [{ sku: "GB-1", quantity: 1 }], paymentMethod: "pickup", customer: pickupDetails }));
  assert.equal(pickup.status, 400);

  // Without a Signature Key the webhook endpoint is off; with one, bad signatures are refused.
  assert.equal((await fetchWorker("/api/payments/authorize-net", { method: "POST", body: "{}" })).status, 404);
  setTestEnv({ ...env, AUTHNET_API_LOGIN_ID: "login", AUTHNET_TRANSACTION_KEY: "key", AUTHNET_SIGNATURE_KEY: "ABCDEF" });
  const unsigned = await fetchWorker("/api/payments/authorize-net", { method: "POST", headers: { "x-anet-signature": `sha512=${"0".repeat(128)}` }, body: "{}" });
  assert.equal(unsigned.status, 401);
});

test("texts go out when an opted-in order is placed and marked ready, after the response", async () => {
  const env = await setUp();
  setTestEnv({ ...env, TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t", TWILIO_FROM: "+15125550000", SITE_URL: "https://shop.test" });
  const { flushWaitUntil } = await import("./support/cloudflare-workers.mjs");
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith("https://api.twilio.com/")) return realFetch(url, init);
    sent.push(Object.fromEntries(new URLSearchParams(init.body)));
    return Response.json({ sid: `SM${sent.length}` }, { status: 201 });
  };
  try {
    const quote = await (await fetchWorker("/api/checkout/quote", json({ items: [{ sku: "GB-1", quantity: 1 }] }))).json();
    assert.equal(quote.smsAvailable, true);
    const placed = await fetchWorker("/api/orders", json({ items: [{ sku: "GB-1", quantity: 1 }], paymentMethod: "pickup", customer: { ...pickupDetails, smsOptIn: true } }));
    assert.equal(placed.status, 201);
    await flushWaitUntil();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].To, "+15125550134");
    assert.equal(sent[0].From, "+15125550000");
    assert.match(sent[0].Body, /^La Buena: we got order LB-\w{6}\. .*https:\/\/shop\.test\/orders\//);

    const cookie = await signIn();
    const [order] = (await (await fetchWorker("/api/admin/orders", { headers: { cookie } })).json()).orders;
    assert.deepEqual(order.texts.map(({ kind, status }) => [kind, status]), [["placed", "sent"]]);
    await fetchWorker(`/api/admin/orders/${order.id}`, { method: "POST", headers: { cookie, origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ action: "ready" }) });
    await flushWaitUntil();
    assert.equal(sent.length, 2);
    assert.match(sent[1].Body, /is ready for pickup/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

async function admin(path, cookie, method = "GET", body) {
  return fetchWorker(path, { method, headers: { cookie, origin: ORIGIN, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
}

test("promotions: staff create a deal, the catalog advertises it, and checkout applies it and codes", async () => {
  await setUp();
  const cookie = await signIn();
  const bad = await admin("/api/admin/promotions", cookie, "POST", { name: "", type: "bundle", amount: "", quantity: "1", appliesTo: "brands", targets: [] });
  assert.equal(bad.status, 400);
  assert.deepEqual(Object.keys((await bad.json()).fieldErrors).sort(), ["amountCents", "name", "quantity", "targets"]);

  const created = await admin("/api/admin/promotions", cookie, "POST", { name: "Geek Bar deal", type: "percent_off", percent: "20", appliesTo: "brands", targets: ["Geek Bar"] });
  assert.equal(created.status, 201);
  await admin("/api/admin/promotions", cookie, "POST", { name: "Welcome", type: "order_off", amount: "5", code: "hello5" });

  const html = await render("/catalog");
  assert.match(html, /Today’s deals/);
  assert.match(html, /20% off/);
  assert.match(html, /<s>\$24\.99<\/s> (<!-- -->)?\$19\.99/);
  assert.doesNotMatch(html, /HELLO5/, "code deals aren't advertised");

  const quote = await (await fetchWorker("/api/checkout/quote", json({ items: [{ sku: "GB-1", quantity: 2 }], code: "hello5" }))).json();
  assert.deepEqual(quote.cart.discounts.map(({ name, amountCents }) => [name, amountCents]), [["Geek Bar deal", 1000], ["Welcome", 500]]);
  assert.equal(quote.cart.appliedCode, "HELLO5");
  assert.equal(quote.cart.totalCents, 3498 + Math.round(3498 * 0.0825));

  const placed = await fetchWorker("/api/orders", json({ items: [{ sku: "GB-1", quantity: 2 }], code: "hello5", paymentMethod: "pickup", customer: pickupDetails, expectedTotalCents: quote.cart.totalCents }));
  assert.equal(placed.status, 201);
  const { order } = await (await fetchWorker(`/api${(await placed.json()).orderUrl}`)).json();
  assert.deepEqual([order.discounts.length, order.totalCents], [2, quote.cart.totalCents]);
});

test("delivery: settings turn it on, addresses are checked, and orders carry the address and fee", async () => {
  await setUp();
  const cookie = await signIn();
  const realFetch = globalThis.fetch;
  let coordinates = { x: -97.70, y: 30.39 };
  globalThis.fetch = async (url, init) =>
    String(url).startsWith("https://geocoding.geo.census.gov/")
      ? Response.json({ result: { addressMatches: [{ matchedAddress: "123 MAIN ST, AUSTIN, TX", coordinates }] } })
      : realFetch(url, init);
  try {
    let quote = await (await fetchWorker("/api/checkout/quote", json({ items: [{ sku: "GB-1", quantity: 1 }], fulfillment: "delivery" }))).json();
    assert.equal(quote.delivery.enabled, false);
    assert.equal(quote.cart.fulfillment, "pickup", "delivery is off until turned on");

    const saved = await admin("/api/admin/settings", cookie, "POST", { section: "delivery", values: { enabled: true, radiusMiles: "5", fee: "4.99", freeOver: "", minimum: "10", categories: ["daily-essentials"], note: "" } });
    assert.equal(saved.status, 200);

    quote = await (await fetchWorker("/api/checkout/quote", json({ items: [{ sku: "GB-1", quantity: 1 }], fulfillment: "delivery" }))).json();
    assert.deepEqual([quote.cart.fulfillment, quote.cart.deliveryFeeCents], ["delivery", 499]);
    const address = { line1: "123 Main St", city: "Austin", zip: "78753" };
    assert.equal((await (await fetchWorker("/api/checkout/delivery-check", json({ address }))).json()).ok, true);

    const order = { items: [{ sku: "GB-1", quantity: 1 }], fulfillment: "delivery", address, paymentMethod: "pickup", customer: pickupDetails };
    coordinates = { x: -97.739754, y: 30.276442 };
    const tooFar = await fetchWorker("/api/orders", json(order));
    assert.equal(tooFar.status, 400);
    assert.match((await tooFar.json()).error, /6\.9 miles away/);

    coordinates = { x: -97.70, y: 30.39 };
    const placed = await fetchWorker("/api/orders", json(order));
    assert.equal(placed.status, 201);
    const { orders } = await (await admin("/api/admin/orders", cookie)).json();
    assert.deepEqual([orders[0].fulfillment, orders[0].deliveryFeeCents, orders[0].deliveryAddress.line1], ["delivery", 499, "123 Main St"]);
    assert.ok(orders[0].deliveryDistance > 0 && orders[0].deliveryDistance < 200);
    assert.match(await render((await placed.json()).orderUrl), /Delivery/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

function inventoryEmail({ from, csv }) {
  const boundary = "XYZ";
  const raw = [
    `From: "Reports" <${from}>`,
    "To: inventory@shop.test",
    "Subject: Daily item report",
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain",
    "",
    "Attached.",
    `--${boundary}`,
    'Content-Type: text/csv; name="items.csv"',
    'Content-Disposition: attachment; filename="items.csv"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(csv).toString("base64"),
    `--${boundary}--`,
    "",
  ].join("\r\n");
  let rejected = null;
  return {
    message: { from, headers: new Headers({ from: `"Reports" <${from}>` }), raw: new Blob([raw]).stream(), setReject: (reason) => { rejected = reason; } },
    rejected: () => rejected,
  };
}

test("emailed inventory reports from allowed senders are imported; others are refused", async () => {
  const env = await setUp();
  const cookie = await signIn();
  await admin("/api/admin/settings", cookie, "POST", { section: "imports", values: { allowedSenders: "reports@pos.test", mode: "partial", maxHiddenPercent: "20" } });
  const { default: worker } = await import("../dist/server/index.js");
  const run = async (email) => {
    const pending = [];
    await worker.email(email.message, env, { waitUntil: (promise) => pending.push(promise), passThroughOnException() {} });
    await Promise.all(pending);
  };

  const stranger = inventoryEmail({ from: "someone@evil.test", csv: "SKU,Name,Category,Price\nX,Bad,Vapes,1\n" });
  await run(stranger);
  assert.match(stranger.rejected(), /approved senders/);

  const report = inventoryEmail({ from: "reports@pos.test", csv: "UPC,Description,Dept,Retail Price,QOH\nGB-1,Geek Bar Pulse · Miami Mint,Accessories,21.99,7\nNEW-9,Ashtray,Accessories,6,4\n" });
  await run(report);
  assert.equal(report.rejected(), null);
  const html = await render("/catalog");
  assert.match(html, /Ashtray/);
  assert.match(html, /\$21\.99/);
  const { syncs } = await (await admin("/api/admin/inventory", cookie)).json();
  assert.deepEqual([syncs[0].source, syncs[0].status, syncs[0].added, syncs[0].updated], ["email", "applied", 1, 1]);
});

test("the import URL needs the secret token", async () => {
  const env = await setUp();
  const post = (token) => {
    const form = new FormData();
    form.append("file", new File(["SKU,Name,Category\nZ1,Lighter,Accessories\n"], "items.csv"));
    return fetchWorker("/api/inventory/import", { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {}, body: form });
  };
  assert.equal((await post("x")).status, 404, "off until a token is set");
  setTestEnv({ ...env, INVENTORY_IMPORT_TOKEN: "a-long-random-secret-token-123" });
  assert.equal((await post("wrong")).status, 401);
  // In the default "full list" mode a one-product file would hide every listed product, so it's held.
  const held = await post("a-long-random-secret-token-123");
  assert.equal(held.status, 202);
  assert.match((await held.json()).reason, /hide 2 of 2 listed products/);
});
