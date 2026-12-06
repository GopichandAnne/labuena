import assert from "node:assert/strict";
import test from "node:test";
import { parseCsv } from "../backend/inventory/csv.ts";
import { buildImageLibrary, imageKey, resolveImage } from "../backend/inventory/images.ts";
import { planSync } from "../backend/inventory/plan.ts";

const library = buildImageLibrary(["catalog/miami-mint.webp", "catalog/gb-2.webp"], ["bobalu-sun-grown-cigar.webp"]);

function product(overrides) {
  return {
    sku: "GB-1", name: "Mint", categoryId: "vapes", brand: null, description: null, priceCents: 2499, stock: 5,
    status: "active", imageRef: null, image: null, tags: [], sortOrder: 0,
    regulated: "none", fdaAuthorized: null, madeIn: null, complianceNote: null, ...overrides,
  };
}

function row(overrides) {
  const fields = product(overrides);
  delete fields.sortOrder;
  delete fields.image;
  delete fields.complianceNote;
  return { row: 2, ...fields };
}

test("image names match loosely against uploaded photos first, then bundled ones", () => {
  assert.equal(imageKey("Photos/Miami Mint (1).JPG"), "miami-mint-1");
  assert.deepEqual(resolveImage("Miami Mint.jpg", "X", library), { image: "/media/catalog/miami-mint.webp" });
  assert.deepEqual(resolveImage("bobalu-sun-grown-cigar", "X", library), { image: "/images/catalog/bobalu-sun-grown-cigar.webp" });
  assert.deepEqual(resolveImage(null, "gb-2", library), { image: "/media/catalog/gb-2.webp" });
  assert.deepEqual(resolveImage("", "nothing", library), { image: null });
  assert.match(resolveImage("missing.png", "X", library).warning, /No photo named "missing.png"/);
});

test("image links are used directly, with share links rewritten to direct links", () => {
  assert.deepEqual(resolveImage("http://cdn.example.com/a.jpg", "X", library), { image: "https://cdn.example.com/a.jpg" });
  assert.deepEqual(resolveImage("https://drive.google.com/file/d/1AbCdEfGhIjKlMn/view?usp=sharing", "X", library), {
    image: "https://drive.google.com/thumbnail?id=1AbCdEfGhIjKlMn&sz=w1600",
  });
  assert.deepEqual(resolveImage("https://www.dropbox.com/s/abc/photo.jpg?dl=0", "X", library), {
    image: "https://www.dropbox.com/s/abc/photo.jpg?raw=1",
  });
  assert.match(resolveImage("javascript:alert(1)", "X", library).warning, /Only https/);
  assert.deepEqual(resolveImage("/images/vape.jpg", "X", library), { image: "/images/vape.jpg" });
  assert.match(resolveImage("//evil.example/x.jpg", "X", library).warning, /No photo named/);
});

test("a full sync adds, updates, leaves alone and hides, in sheet order", () => {
  const existing = [
    product({ sku: "GB-1", stock: 5, sortOrder: 0 }),
    product({ sku: "GB-2", name: "Same", sortOrder: 1, image: "/media/catalog/gb-2.webp" }),
    product({ sku: "OLD", name: "Discontinued", sortOrder: 2 }),
    product({ sku: "GONE", name: "Already hidden", status: "hidden", sortOrder: 3 }),
  ];
  const plan = planSync(existing, [
    row({ sku: "NEW", name: "New one", imageRef: "Miami Mint.jpg" }),
    row({ sku: "gb-1", stock: 2 }),
    row({ sku: "GB-2", name: "Same" }),
  ], library, { fullSync: true });

  assert.deepEqual(plan.added.map((p) => p.sku), ["NEW"]);
  assert.deepEqual(plan.updated, [{ row: 2, sku: "GB-1", name: "Mint", changes: [{ field: "stock", from: 5, to: 2 }] }]);
  assert.equal(plan.unchanged, 1);
  assert.deepEqual(plan.hidden, [{ sku: "OLD", name: "Discontinued" }]);
  assert.deepEqual(plan.writes.map(({ sku, sortOrder, image }) => [sku, sortOrder, image]), [
    ["NEW", 0, "/media/catalog/miami-mint.webp"],
    ["GB-1", 1, null],
    ["GB-2", 2, "/media/catalog/gb-2.webp"],
  ]);
  assert.deepEqual(plan.withoutPhoto.map((p) => p.sku), ["GB-1"]);
});

test("a partial sync hides nothing and keeps the featured order of existing products", () => {
  const existing = [product({ sku: "A", sortOrder: 4 }), product({ sku: "B", sortOrder: 9 })];
  const plan = planSync(existing, [row({ sku: "NEW" }), row({ sku: "B", priceCents: 100 })], library, { fullSync: false });
  assert.deepEqual(plan.hidden, []);
  assert.deepEqual(plan.writes.map(({ sku, sortOrder }) => [sku, sortOrder]), [["NEW", 10], ["B", 9]]);
});

test("a newly uploaded photo shows up as an update even when the sheet is unchanged", () => {
  const plan = planSync([product({ sku: "GB-2" })], [row({ sku: "GB-2" })], library, { fullSync: true });
  assert.deepEqual(plan.updated[0].changes, [{ field: "image", from: null, to: "/media/catalog/gb-2.webp" }]);
});

test("CSV handles quotes, embedded commas and line breaks, CRLF, BOM and semicolons", () => {
  assert.deepEqual(parseCsv('﻿SKU,Name\r\nA,"Pipe, glass ""12in"""\r\nB,"two\nlines"\r\n'), [
    ["SKU", "Name"], ["A", 'Pipe, glass "12in"'], ["B", "two\nlines"],
  ]);
  assert.deepEqual(parseCsv("SKU;Name;Price\nA;Grinder;9,50"), [["SKU", "Name", "Price"], ["A", "Grinder", "9,50"]]);
  assert.deepEqual(parseCsv("a\tb\n1\t2"), [["a", "b"], ["1", "2"]]);
});

test("unchanged products in the same position are not rewritten", () => {
  const plan = planSync([product({ sku: "A", sortOrder: 0 })], [row({ sku: "A" })], library, { fullSync: true });
  assert.equal(plan.unchanged, 1);
  assert.deepEqual(plan.writes, []);
});

test("columns missing from the sheet keep existing values; blank cells in present columns clear them", () => {
  const existing = [product({ sku: "A", brand: "Geek Bar", description: "Old", imageRef: "miami-mint.jpg", image: "/media/catalog/miami-mint.webp", tags: ["mint"] })];
  const sheetRow = row({ sku: "A", priceCents: 1999, brand: null, description: null, imageRef: null, tags: [] });

  const short = planSync(existing, [sheetRow], library, { fullSync: true, columns: ["sku", "name", "category", "price"] });
  assert.deepEqual(short.updated[0].changes, [{ field: "priceCents", from: 2499, to: 1999 }]);
  assert.equal(short.writes[0].image, "/media/catalog/miami-mint.webp");

  const full = planSync(existing, [sheetRow], library, { fullSync: true, columns: ["sku", "name", "category", "price", "brand", "description", "image", "tags", "stock", "status"] });
  assert.deepEqual(full.updated[0].changes.map((change) => change.field), ["brand", "description", "priceCents", "imageRef", "tags"]);

  // New products just use defaults for missing columns.
  const added = planSync([], [row({ sku: "B", stock: null })], library, { fullSync: true, columns: ["sku", "name", "category"] });
  assert.equal(added.writes[0].stock, null);
});

test("a hidden product stays hidden without a Status column, with a warning", () => {
  const plan = planSync([product({ sku: "A", status: "hidden" })], [row({ sku: "A" })], library, { fullSync: true, columns: ["sku", "name", "category"] });
  assert.equal(plan.unchanged, 1);
  assert.match(plan.issues[0].message, /stays hidden/);
});
