import { eq } from "drizzle-orm";
import type { CatalogProduct } from "../../app/(shop)/catalog/catalog-data.ts";
import { getDb, isMissingTableError, type Database } from "../db/index.ts";
import { products } from "../db/schema.ts";
import { availableUnits } from "../orders/store.ts";

/** Listed products in featured order, shaped for the storefront. */
export async function listCatalogProducts(db: Database): Promise<CatalogProduct[]> {
  const rows = await db
    .select({
      sku: products.sku,
      name: products.name,
      categoryId: products.categoryId,
      brand: products.brand,
      description: products.description,
      image: products.image,
      priceCents: products.priceCents,
      // Units not already reserved by open orders.
      stock: availableUnits,
      tags: products.tags,
    })
    .from(products)
    .where(eq(products.status, "active"))
    .orderBy(products.sortOrder, products.name);

  // Leave out empty fields so the page payload stays small.
  return rows.map((row) => {
    const product: CatalogProduct = { id: row.sku, name: row.name, categoryId: row.categoryId };
    if (row.brand) product.brand = row.brand;
    if (row.description) product.description = row.description;
    if (row.image) product.image = row.image;
    if (row.priceCents != null) product.priceCents = row.priceCents;
    if (row.stock != null) product.stock = Math.max(row.stock, 0);
    if (row.tags.length) product.tags = row.tags;
    return product;
  });
}

/**
 * The storefront's product list. If the database isn't set up yet (no
 * migrations applied), the catalog shows its "not listed yet" state instead of
 * an error page, and the problem is logged.
 */
export async function getStorefrontProducts(): Promise<CatalogProduct[]> {
  try {
    return await listCatalogProducts(getDb());
  } catch (error) {
    if (!isMissingTableError(error)) throw error;
    console.error("The products table doesn't exist yet. Run `npm run db:migrate` (or db:migrate:remote).");
    return [];
  }
}
