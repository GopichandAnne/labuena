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
      ["GB-1", "Geek Bar Pulse · Miami Mint", "Vapes", "Geek Bar", 24.99, 2, "https://cdn.example.com/mint.jpg"],
      ["CIG-1", "Bobalu Sun Grown", "Cigars", "Bobalu", 7.95, 0, "bobalu-sun-grown-cigar.webp"],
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
  assert.equal(response.headers.get("location"), `${ORIGIN}/admin/inventory`);
  const cookie = response.headers.get("set-cookie");
  assert.match(cookie, /^admin_session=v1\.\d+\./);
  assert.match(cookie, /HttpOnly; SameSite=Strict/);
  return cookie.split(";")[0];
}

test("the homepage links to the catalog", async () => {
  await setUp();
  const html = await render("/");
  assert.match(html, /# Smoke Shop/);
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
    assert.match(html, /Are you 21 or older\?/, path);
    assert.match(html, /<div class="age-gated" inert="">/, path);
    assert.doesNotMatch(await render(path), /Are you 21 or older/, path);
  }
  // The page is still there underneath, for search engines.
  assert.match(await render("/catalog", { cookie: "" }), /Geek Bar Pulse · Miami Mint/);
  // Admin and the restricted page are never gated.
  assert.doesNotMatch(await render("/admin/login", { cookie: "" }), /Are you 21 or older/);
  const restricted = await render("/age-restricted", { cookie: "" });
  assert.match(restricted, /Sorry, you must be 21 or older/);
  assert.doesNotMatch(restricted, /Are you 21 or older/);
});

test("answering the age gate", async () => {
  await setUp();
  const answer = (answer, next) =>
    fetchWorker("/api/age", { method: "POST", body: new URLSearchParams({ answer, next }) });

  const yes = await answer("yes", "/catalog?q=mint");
  assert.equal(yes.status, 303);
  assert.equal(yes.headers.get("location"), `${ORIGIN}/catalog?q=mint`);
  assert.match(yes.headers.get("set-cookie"), /^age_ok=21; Path=\/; Max-Age=2592000; HttpOnly; SameSite=Lax$/);

  assert.equal((await answer("yes", "https://evil.example/")).headers.get("location"), `${ORIGIN}/`);

  const no = await answer("no", "/catalog");
  assert.equal(no.headers.get("location"), `${ORIGIN}/age-restricted`);
  assert.equal(no.headers.get("set-cookie"), null);
});
