// Loads the sample products in backend/db/sample-products.json into the LOCAL
// D1 database, so `npm run dev` has a catalog to show. Real inventory comes from
// the Excel upload at /admin/inventory, not from this script.
//
// Usage: npm run db:seed
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const products = JSON.parse(readFileSync(new URL("../backend/db/sample-products.json", import.meta.url), "utf8"));
const quote = (value) => (value == null ? "NULL" : typeof value === "number" ? String(value) : `'${String(value).replace(/'/g, "''")}'`);

// Sample stock levels so the "Only N left" and "Sold out" badges can be seen.
const sampleStock = (index) => (index % 11 === 5 ? 0 : index % 7 === 3 ? 2 : 12);

const statements = products.map((product, index) => {
  const values = [
    product.id, product.name, product.categoryId, product.brand ?? null, product.description ?? null,
    product.priceCents ?? null, sampleStock(index), "active", product.image?.split("/").pop() ?? null, product.image ?? null,
    JSON.stringify(product.tags ?? []), index,
  ].map(quote);
  return `INSERT INTO products (sku, name, category_id, brand, description, price_cents, stock, status, image_ref, image, tags, sort_order)
VALUES (${values.join(", ")})
ON CONFLICT(sku) DO UPDATE SET name = excluded.name, category_id = excluded.category_id, brand = excluded.brand,
  description = excluded.description, price_cents = excluded.price_cents, stock = excluded.stock, status = excluded.status,
  image_ref = excluded.image_ref, image = excluded.image, tags = excluded.tags, sort_order = excluded.sort_order,
  updated_at = CURRENT_TIMESTAMP;`;
});

mkdirSync(".wrangler", { recursive: true });
writeFileSync(".wrangler/seed-sample-products.sql", statements.join("\n"));
execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "--file", ".wrangler/seed-sample-products.sql"], { stdio: "inherit" });
console.log(`Loaded ${products.length} sample products into the local database.`);
