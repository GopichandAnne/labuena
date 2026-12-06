import assert from "node:assert/strict";
import test from "node:test";
import { parseInventorySheet, parsePrice, parseStatus, parseStock, parseTags } from "../backend/inventory/sheet.ts";

const header = ["SKU", "Name", "Category", "Brand", "Price", "Stock", "Status", "Image", "Description", "Tags"];

test("reads a well-formed sheet into typed rows", () => {
  const { rows, issues, ignoredColumns } = parseInventorySheet([
    header,
    ["GB-1", "Geek Bar Pulse · Mint", "Vapes", "Geek Bar", 24.99, 12, "Active", "mint.jpg", "Disposable", "mint, menthol, Mint"],
    [10045, "Bobalu Maduro", "premium cigars", null, "$1,299.50", "3", "", "", null, ""],
  ]);
  assert.deepEqual(issues, []);
  assert.deepEqual(ignoredColumns, []);
  assert.deepEqual(rows, [
    { row: 2, sku: "GB-1", name: "Geek Bar Pulse · Mint", categoryId: "vapes", brand: "Geek Bar", description: "Disposable", priceCents: 2499, stock: 12, status: "active", outOfStock: false, imageRef: "mint.jpg", tags: ["mint", "menthol"], regulated: "ends", fdaAuthorized: null, madeIn: null },
    { row: 3, sku: "10045", name: "Bobalu Maduro", categoryId: "premium-cigars", brand: null, description: null, priceCents: 129950, stock: 3, status: "active", outOfStock: false, imageRef: null, tags: [], regulated: "tobacco", fdaAuthorized: null, madeIn: null },
  ]);
});

test("matches headers loosely, skips a title row and blank rows, and ignores unknown columns", () => {
  const { rows, issues, columns, ignoredColumns } = parseInventorySheet([
    ["La Buena inventory — December", null, null],
    ["Item Code", "Product Name", "Department", "Qty On-Hand", "Retail Price", "Supplier"],
    [null, null, null, null, null, null],
    ["A1", "Grinder", "Accessories", 0, 9, "Acme"],
  ]);
  assert.deepEqual(issues, []);
  assert.deepEqual(columns, { sku: "Item Code", name: "Product Name", category: "Department", stock: "Qty On-Hand", price: "Retail Price" });
  assert.deepEqual(ignoredColumns, ["Supplier"]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].row, 4);
  assert.equal(rows[0].categoryId, "daily-essentials");
  assert.equal(rows[0].stock, 0);
});

test("reports missing required columns and a missing header row", () => {
  assert.match(parseInventorySheet([["SKU", "Price"], ["A", 1]]).issues[0].message, /Missing required columns: Name, Category/);
  assert.match(parseInventorySheet([["hello"], ["world"]]).issues[0].message, /Couldn't find the header row/);
  assert.match(parseInventorySheet([header]).issues[0].message, /no products/);
});

test("flags every bad row with its Excel row number and keeps the good ones", () => {
  const { rows, issues } = parseInventorySheet([
    header,
    ["A", "Good", "Vapes", null, 10, 1],
    ["", "No SKU", "Vapes"],
    ["B", "", "Vapes"],
    ["C", "Bad category", "Furniture"],
    ["D", "Bad price", "Vapes", null, "ten"],
    ["E", "Bad stock", "Vapes", null, 5, 2.5],
    ["a", "Duplicate SKU", "Vapes"],
    ["F", "Bad status", "Vapes", null, null, null, "maybe"],
    ["G", "Negative stock", "Vapes", null, null, -3],
  ]);
  const errors = issues.filter((issue) => issue.level === "error").map(({ row, column }) => `${row}:${column}`);
  assert.deepEqual(errors, ["3:SKU", "4:Name", "5:Category", "6:Price", "7:Stock", "8:SKU", "9:Status"]);
  assert.match(issues.find((issue) => issue.row === 8).message, /also used on row 2/);
  assert.deepEqual(issues.filter((issue) => issue.level === "warning").map(({ row }) => row), [10]);
  assert.deepEqual(rows.map((row) => row.sku), ["A", "G"]);
  assert.equal(rows[1].stock, 0);
});

test("parses prices, stock, status and tags the way people type them", () => {
  assert.deepEqual(parsePrice(19.999), { cents: 2000 });
  assert.deepEqual(parsePrice(" $ 1,024.5 "), { cents: 102450 });
  assert.deepEqual(parsePrice("9,50"), { cents: 950 });
  assert.deepEqual(parsePrice("2,000"), { cents: 200000 });
  assert.ok(parsePrice("1,2,3").error);
  assert.deepEqual(parsePrice("Call"), { cents: null });
  assert.deepEqual(parsePrice(null), { cents: null });
  assert.ok(parsePrice(-1).error);
  assert.ok(parsePrice(25000).error);
  assert.deepEqual(parseStock("1,200"), { stock: 1200 });
  assert.deepEqual(parseStock("4.0"), { stock: 4 });
  assert.deepEqual(parseStock(""), { stock: null });
  assert.equal(parseStatus("NO").status, "hidden");
  assert.equal(parseStatus(true).status, "active");
  assert.equal(parseStatus(false).status, "hidden");
  assert.deepEqual(parseTags("a; b | c\nA"), ["a", "b", "c"]);
});

test("keeps large numeric SKUs such as barcodes exact", () => {
  const { rows } = parseInventorySheet([header, [850006589178, "Barcode item", "Vapes"]]);
  assert.equal(rows[0].sku, "850006589178");
});
