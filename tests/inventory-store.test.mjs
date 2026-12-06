import assert from "node:assert/strict";
import test from "node:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../backend/db/schema.ts";
import { listCatalogProducts } from "../backend/catalog/products.ts";
import { buildImageLibrary } from "../backend/inventory/images.ts";
import { planSync } from "../backend/inventory/plan.ts";
import { parseInventorySheet } from "../backend/inventory/sheet.ts";
import { applySyncPlan, listRecentSyncs, loadProductRecords } from "../backend/inventory/store.ts";
import { TestD1 } from "./support/d1.mjs";

const library = buildImageLibrary(["catalog/a.webp"], []);
const header = ["SKU", "Name", "Category", "Price", "Stock", "Status", "Tags"];

/** Marks every row as an FDA-authorized, US-made product so vape rows can be listed. */
function compliant(matrix) {
  const [head, ...rows] = matrix;
  return [[...head, "FDA authorized", "Made in"], ...rows.map((row) => [...row, ...Array(Math.max(0, head.length - row.length)).fill(null), "Yes", "USA"])];
}

async function sync(db, matrix, fullSync = true) {
  const parsed = parseInventorySheet(compliant(matrix));
  assert.deepEqual(parsed.issues.filter((issue) => issue.level === "error"), []);
  const plan = planSync(await loadProductRecords(db), parsed.rows, library, { fullSync });
  return applySyncPlan(db, plan, "inventory.xlsx");
}

test("syncing sheets creates, updates and hides products, and the catalog lists only active ones", async () => {
  const db = drizzle(await TestD1.create(), { schema });

  assert.deepEqual(await sync(db, [header, ["A", "Alpha", "Vapes", 10, 3, "", "mint, ice"], ["B", "Beta", "Premium cigars", "", "", "", ""]]), {
    added: 2, updated: 0, hidden: 0, unchanged: 0,
  });
  assert.deepEqual(await listCatalogProducts(db), [
    { id: "A", name: "Alpha", categoryId: "vapes", regulated: "ends", nicotineWarning: true, image: "/media/catalog/a.webp", priceCents: 1000, stock: 3, tags: ["mint", "ice"] },
    { id: "B", name: "Beta", categoryId: "premium-cigars", regulated: "tobacco" },
  ]);

  // B moves to the top and C is new; A is dropped from the sheet.
  assert.deepEqual(await sync(db, [header, ["B", "Beta", "Premium cigars", 5], ["C", "Gamma", "Glass", 1, 0, "hidden"]]), {
    added: 1, updated: 1, hidden: 1, unchanged: 0,
  });
  assert.deepEqual((await listCatalogProducts(db)).map((product) => product.id), ["B"]);
  const records = await loadProductRecords(db);
  assert.deepEqual(records.map(({ sku, status, sortOrder }) => [sku, status, sortOrder]), [
    ["A", "hidden", 0], ["B", "active", 0], ["C", "hidden", 1],
  ]);

  // A partial sheet brings A back without touching the others.
  assert.deepEqual(await sync(db, [header, ["a", "Alpha", "Vapes", 10, 3, "active", "mint, ice"]], false), {
    added: 0, updated: 1, hidden: 0, unchanged: 0,
  });
  assert.deepEqual((await listCatalogProducts(db)).map((product) => product.id), ["A", "B"]);

  const history = await listRecentSyncs(db);
  assert.deepEqual(history.map(({ mode, added, updated, hidden }) => [mode, added, updated, hidden]), [
    ["partial", 0, 1, 0], ["full", 1, 1, 1], ["full", 2, 0, 0],
  ]);
});

test("a large sheet is written in chunks within D1's parameter limit", async () => {
  const db = drizzle(await TestD1.create(), { schema });
  const rows = Array.from({ length: 450 }, (_, index) => [`SKU-${index}`, `Product ${index}`, "Vapes", 1 + index, index]);
  assert.equal((await sync(db, [header, ...rows])).added, 450);
  assert.equal((await listCatalogProducts(db)).length, 450);
});

test("a failed sync changes nothing", async () => {
  const d1 = await TestD1.create();
  const db = drizzle(d1, { schema });
  await sync(db, [header, ["A", "Alpha", "Vapes", 10]]);
  const plan = planSync(await loadProductRecords(db), parseInventorySheet(compliant([header, ["A", "Renamed", "Vapes", 10], ["B", "Beta", "Vapes"]])).rows, library, { fullSync: true });
  d1.db.exec("CREATE TRIGGER fail_sync_log BEFORE INSERT ON inventory_syncs BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  await assert.rejects(applySyncPlan(db, plan, "x.xlsx"));
  assert.deepEqual(await listCatalogProducts(db), [{ id: "A", name: "Alpha", categoryId: "vapes", regulated: "ends", nicotineWarning: true, image: "/media/catalog/a.webp", priceCents: 1000 }]);
});

test("relinking picks up photos uploaded or removed after the sync", async () => {
  const db = drizzle(await TestD1.create(), { schema });
  await sync(db, [header, ["A", "Alpha", "Vapes"], ["B", "Beta", "Vapes"]]);
  const { relinkPhotos } = await import("../backend/inventory/store.ts");
  assert.equal(await relinkPhotos(db, buildImageLibrary(["catalog/b.png"], [])), 2);
  assert.deepEqual((await listCatalogProducts(db)).map((product) => product.image), [undefined, "/media/catalog/b.png"]);
  assert.equal(await relinkPhotos(db, buildImageLibrary(["catalog/b.png"], [])), 0);
});
