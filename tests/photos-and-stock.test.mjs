import assert from "node:assert/strict";
import test from "node:test";
import { buildImageLibrary, resolveImages, splitImageRefs } from "../backend/inventory/images.ts";
import { parseInventorySheet } from "../backend/inventory/sheet.ts";
import { planSync } from "../backend/inventory/plan.ts";

const library = buildImageLibrary(["catalog/0716-1.webp", "catalog/0716.webp", "catalog/0716-2.webp", "catalog/0716-3.jpg", "catalog/front.jpg", "catalog/back.png"], []);

test("photos named after the SKU are used in order: SKU, SKU-2, SKU-3", () => {
  assert.deepEqual(resolveImages(null, "0716", library).images, ["/media/catalog/0716.webp", "/media/catalog/0716-2.webp", "/media/catalog/0716-3.jpg"]);
  assert.deepEqual(resolveImages(null, "9999", library).images, []);
});

test("the Image column can list several photos, main photo first", () => {
  assert.deepEqual(splitImageRefs("front.jpg | back.png\nhttps://x.test/a.jpg"), ["front.jpg", "back.png", "https://x.test/a.jpg"]);
  const { images, warnings } = resolveImages("back.png | front.jpg | missing.jpg", "0716", library);
  assert.deepEqual(images, ["/media/catalog/back.png", "/media/catalog/front.jpg"]);
  assert.match(warnings[0], /No photo named "missing.jpg"/);
});

test("Status 'Out of stock' lists the product as out of stock; a sheet without Status keeps the flag", () => {
  const parsed = parseInventorySheet([["SKU", "Name", "Category", "Price", "Status", "Image"], ["0716", "Backwoods", "Cigars", 7, "Out of stock", ""]]);
  assert.deepEqual(parsed.issues, []);
  const [row] = parsed.rows;
  assert.deepEqual([row.status, row.outOfStock], ["active", true]);
  const plan = planSync([], parsed.rows, library, { fullSync: true });
  assert.deepEqual([plan.writes[0].outOfStock, plan.writes[0].image, plan.writes[0].gallery.length], [true, "/media/catalog/0716.webp", 2]);

  const current = plan.writes;
  const noStatus = parseInventorySheet([["SKU", "Name", "Category", "Price"], ["0716", "Backwoods", "Cigars", 8]]);
  assert.equal(planSync(current, noStatus.rows, library, { fullSync: false, columns: Object.keys(noStatus.columns) }).writes[0].outOfStock, true);
  const back = parseInventorySheet([["SKU", "Name", "Category", "Price", "Status"], ["0716", "Backwoods", "Cigars", 7, "Active"]]);
  const update = planSync(current, back.rows, library, { fullSync: false, columns: Object.keys(back.columns) });
  assert.deepEqual(update.updated[0].changes.map((change) => change.field), ["outOfStock"]);
});
