import assert from "node:assert/strict";
import test from "node:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../backend/db/schema.ts";
import { autoImport } from "../backend/inventory/auto-import.ts";
import { loadDepartmentMap, saveDepartmentMappings } from "../backend/inventory/departments.ts";
import { pickInventoryAttachment, readInventoryBytes } from "../backend/inventory/files.ts";
import { buildImageLibrary } from "../backend/inventory/images.ts";
import { senderAddress } from "../backend/inventory/inbound.ts";
import { parseInventorySheet } from "../backend/inventory/sheet.ts";
import { listRecentSyncs, loadProductRecords } from "../backend/inventory/store.ts";
import { DEFAULT_SETTINGS } from "../backend/settings/store.ts";
import { TestD1 } from "./support/d1.mjs";

// Roughly what a POS item export looks like: UPC, description, department, retail, QOH.
const POS_HEADER = ["UPC", "Description", "Dept", "Retail Price", "QOH", "Vendor"];

async function setUp() {
  const db = drizzle(await TestD1.create(), { schema });
  const saved = [];
  const deps = {
    library: buildImageLibrary([], []),
    saveForReview: async (fileName, cells) => {
      saved.push({ fileName, cells });
      return `imports/${saved.length}.json`;
    },
  };
  return { db, deps, saved };
}

const settings = DEFAULT_SETTINGS.imports;

test("POS exports work: Description becomes the name, and mapped departments are used or skipped", async () => {
  const { db } = await setUp();
  await saveDepartmentMappings(db, [{ department: "DISPOSABLE", categoryId: "vapes" }, { department: "Lottery", categoryId: null }]);
  const parsed = parseInventorySheet(
    [POS_HEADER, ["850006589178", "GEEK BAR PULSE MIAMI MINT", "Disposable", 24.99, 12, "Geek"], ["111", "SCRATCH TICKET", "LOTTERY", 5, 100, ""], ["222", "MYSTERY", "Snacks", 2, 1, ""]],
    { departments: await loadDepartmentMap(db) },
  );
  assert.equal(parsed.columns.name, "Description");
  assert.deepEqual(parsed.rows.map(({ sku, name, categoryId, priceCents, stock }) => [sku, name, categoryId, priceCents, stock]), [
    ["850006589178", "GEEK BAR PULSE MIAMI MINT", "vapes", 2499, 12],
  ]);
  assert.deepEqual(parsed.skipped, [{ department: "LOTTERY", count: 1 }]);
  assert.deepEqual(parsed.unmappedDepartments, [{ department: "Snacks", count: 1 }]);
  assert.deepEqual(parsed.errorSkus, ["222"]);
});

test("a clean report is applied automatically and logged", async () => {
  const { db, deps } = await setUp();
  const result = await autoImport(db, { fileName: "items.xlsx", source: "email", cells: [POS_HEADER, ["1", "Grinder", "Accessories", 10, 3, ""], ["2", "Tray", "Accessories", 8, 0, ""]] }, settings, deps);
  assert.deepEqual([result.status, result.added], ["applied", 2]);
  const [sync] = await listRecentSyncs(db);
  assert.deepEqual([sync.source, sync.status, sync.added], ["email", "applied", 2]);
});

test("unmapped departments, a broken file, many bad rows, or mass-hiding hold the import for review", async () => {
  const { db, deps, saved } = await setUp();
  const unmapped = await autoImport(db, { fileName: "a.csv", source: "api", cells: [POS_HEADER, ["1", "Gum", "Candy", 1, 1, ""]] }, settings, deps);
  assert.equal(unmapped.status, "held");
  assert.match(unmapped.reason, /Map these departments.*Candy \(1\)/);
  assert.equal(saved.length, 1, "the file is kept for review");

  const broken = await autoImport(db, { fileName: "b.csv", source: "api", cells: [["hello"], ["world"]] }, settings, deps);
  assert.match(broken.reason, /header row/);

  const badRows = Array.from({ length: 10 }, (_, index) => [`S${index}`, index < 3 ? "" : `Item ${index}`, "Accessories", 1, 1, ""]);
  assert.match((await autoImport(db, { fileName: "c.csv", source: "api", cells: [POS_HEADER, ...badRows] }, settings, deps)).reason, /3 of 10 rows have problems/);

  // 10 products listed; a report with only 1 of them would hide 90%.
  const full = Array.from({ length: 10 }, (_, index) => [`P${index}`, `Product ${index}`, "Accessories", 5, 5, ""]);
  assert.equal((await autoImport(db, { fileName: "d.csv", source: "api", cells: [POS_HEADER, ...full] }, settings, deps)).status, "applied");
  const shrunk = await autoImport(db, { fileName: "e.csv", source: "api", cells: [POS_HEADER, full[0]] }, settings, deps);
  assert.equal(shrunk.status, "held");
  assert.match(shrunk.reason, /hide 9 of 10 listed products \(limit 20%\)/);
  assert.equal((await loadProductRecords(db)).filter((product) => product.status === "active").length, 10, "nothing changed");

  const held = (await listRecentSyncs(db)).filter((sync) => sync.status === "held");
  assert.equal(held.length, 4);
});

test("a row with a problem doesn't get its product hidden by a full import", async () => {
  const { db, deps } = await setUp();
  const rows = Array.from({ length: 60 }, (_, index) => [`P${index}`, `Product ${index}`, "Accessories", 5, 5, ""]);
  await autoImport(db, { fileName: "a.csv", source: "api", cells: [POS_HEADER, ...rows] }, settings, deps);
  rows[0] = ["P0", "Product 0", "Accessories", "ten", 5, ""]; // bad price
  const result = await autoImport(db, { fileName: "b.csv", source: "api", cells: [POS_HEADER, ...rows] }, settings, deps);
  assert.deepEqual([result.status, result.hidden], ["applied", 0]);
  assert.match(result.note, /1 row\(s\) with problems were left unchanged/);
});

test("server-side file reading and email helpers", async () => {
  const cells = await readInventoryBytes("items.csv", new TextEncoder().encode("SKU,Name,Category\nA,Tray,Accessories\n").buffer);
  assert.deepEqual(cells, [["SKU", "Name", "Category"], ["A", "Tray", "Accessories"]]);
  await assert.rejects(readInventoryBytes("items.pdf", new ArrayBuffer(4)), /isn't an \.xlsx or \.csv/);
  assert.equal(pickInventoryAttachment([{ filename: "logo.png" }, { filename: "Items Report.XLSX" }]).filename, "Items Report.XLSX");
  assert.equal(senderAddress('"Modisoft Reports" <Reports@Modisoft.com>'), "reports@modisoft.com");
});
