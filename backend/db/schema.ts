import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * One row per product the shop sells. The SKU from the inventory spreadsheet is
 * the primary key, so re-uploading a sheet updates products instead of
 * duplicating them. Products are never deleted by a sync, only hidden, so
 * future orders can always point back at what was bought.
 */
export const products = sqliteTable(
  "products",
  {
    sku: text("sku").primaryKey(),
    name: text("name").notNull(),
    categoryId: text("category_id").notNull(),
    brand: text("brand"),
    description: text("description"),
    /** Price in cents. Null shows "Call for price". */
    priceCents: integer("price_cents"),
    /** Units on hand. Null means stock is not tracked for this product. */
    stock: integer("stock"),
    /** "active" products are listed in the catalog; "hidden" ones are not. */
    status: text("status", { enum: ["active", "hidden"] }).notNull().default("active"),
    /** What the spreadsheet's Image column said, kept so exports round-trip. */
    imageRef: text("image_ref"),
    /** The resolved URL or site path the storefront displays. */
    image: text("image"),
    /** JSON array of search tags. */
    tags: text("tags", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    /** Featured order: the product's row position in the last full sync. */
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("products_status_sort_idx").on(table.status, table.sortOrder),
    index("products_category_idx").on(table.categoryId),
  ],
);

/** One row per spreadsheet applied from /admin/inventory. */
export const inventorySyncs = sqliteTable("inventory_syncs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  fileName: text("file_name").notNull(),
  /** "full": products missing from the file were hidden. "partial": they were left alone. */
  mode: text("mode", { enum: ["full", "partial"] }).notNull(),
  rowCount: integer("row_count").notNull(),
  added: integer("added").notNull(),
  updated: integer("updated").notNull(),
  hidden: integer("hidden").notNull(),
  unchanged: integer("unchanged").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export type ProductRow = typeof products.$inferSelect;
export type NewProductRow = typeof products.$inferInsert;
export type InventorySyncRow = typeof inventorySyncs.$inferSelect;
