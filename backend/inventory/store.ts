import { desc, eq, inArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Database } from "../db/index.ts";
import { inventorySyncs, products, type InventorySyncRow } from "../db/schema.ts";
import { resolveImages, type ImageLibrary } from "./images.ts";
import type { ProductRecord, SyncPlan } from "./plan.ts";

/** D1 allows 100 bound parameters per statement; a product row uses 16. */
// D1 allows 100 bound parameters per statement; a product row uses 18.
const ROWS_PER_INSERT = 5;
const SKUS_PER_UPDATE = 90;

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) chunks.push(items.slice(index, index + size));
  return chunks;
}

/** Every product, listed or hidden, in featured order. */
export async function loadProductRecords(db: Database): Promise<ProductRecord[]> {
  return db
    .select({
      sku: products.sku,
      name: products.name,
      categoryId: products.categoryId,
      brand: products.brand,
      description: products.description,
      priceCents: products.priceCents,
      stock: products.stock,
      status: products.status,
      outOfStock: products.outOfStock,
      imageRef: products.imageRef,
      image: products.image,
      gallery: products.gallery,
      tags: products.tags,
      sortOrder: products.sortOrder,
      regulated: products.regulated,
      fdaAuthorized: products.fdaAuthorized,
      madeIn: products.madeIn,
      complianceNote: products.complianceNote,
    })
    .from(products)
    .orderBy(products.sortOrder, products.name);
}

export type AppliedSync = {
  added: number;
  updated: number;
  hidden: number;
  unchanged: number;
};

/**
 * Writes a sync plan in a single D1 batch, which runs as one transaction: a
 * failure part-way leaves the catalog exactly as it was.
 */
export type SyncSource = "upload" | "email" | "api";

export async function applySyncPlan(
  db: Database,
  plan: SyncPlan,
  fileName: string,
  { source = "upload", note = null }: { source?: SyncSource; note?: string | null } = {},
): Promise<AppliedSync> {
  const summary: AppliedSync = {
    added: plan.added.length,
    updated: plan.updated.length,
    hidden: plan.hidden.length,
    unchanged: plan.unchanged,
  };
  const statements: BatchItem<"sqlite">[] = [];

  for (const rows of chunk(plan.writes, ROWS_PER_INSERT)) {
    statements.push(
      db
        .insert(products)
        .values(rows)
        .onConflictDoUpdate({
          target: products.sku,
          set: {
            name: sql.raw("excluded.name"),
            categoryId: sql.raw("excluded.category_id"),
            brand: sql.raw("excluded.brand"),
            description: sql.raw("excluded.description"),
            priceCents: sql.raw("excluded.price_cents"),
            stock: sql.raw("excluded.stock"),
            status: sql.raw("excluded.status"),
            imageRef: sql.raw("excluded.image_ref"),
            image: sql.raw("excluded.image"),
            gallery: sql.raw("excluded.gallery"),
            outOfStock: sql.raw("excluded.out_of_stock"),
            tags: sql.raw("excluded.tags"),
            sortOrder: sql.raw("excluded.sort_order"),
            regulated: sql.raw("excluded.regulated"),
            fdaAuthorized: sql.raw("excluded.fda_authorized"),
            madeIn: sql.raw("excluded.made_in"),
            complianceNote: sql.raw("excluded.compliance_note"),
            updatedAt: sql`CURRENT_TIMESTAMP`,
          },
        }),
    );
  }

  for (const skus of chunk(plan.hidden.map((product) => product.sku), SKUS_PER_UPDATE)) {
    statements.push(
      db.update(products).set({ status: "hidden", updatedAt: sql`CURRENT_TIMESTAMP` }).where(inArray(products.sku, skus)),
    );
  }

  statements.push(
    db.insert(inventorySyncs).values({
      fileName: fileName.slice(0, 200) || "inventory",
      mode: plan.mode,
      rowCount: plan.added.length + plan.updated.length + plan.unchanged,
      source,
      note,
      ...summary,
    }),
  );

  await db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  return summary;
}

export async function listRecentSyncs(db: Database, limit = 10): Promise<InventorySyncRow[]> {
  return db.select().from(inventorySyncs).orderBy(desc(inventorySyncs.id)).limit(limit);
}

/**
 * Re-matches every product's photo against the current photo library, so a
 * photo uploaded (or deleted) after the last sync takes effect immediately.
 * Returns how many products changed.
 */
export async function relinkPhotos(db: Database, library: ImageLibrary): Promise<number> {
  const statements: BatchItem<"sqlite">[] = [];
  for (const product of await loadProductRecords(db)) {
    const { images } = resolveImages(product.imageRef, product.sku, library);
    const image = images[0] ?? null;
    const gallery = images.slice(1);
    if (image !== product.image || JSON.stringify(gallery) !== JSON.stringify(product.gallery)) {
      statements.push(db.update(products).set({ image, gallery, updatedAt: sql`CURRENT_TIMESTAMP` }).where(eq(products.sku, product.sku)));
    }
  }
  if (statements.length) await db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  return statements.length;
}

/** Logs an automatic import that was held for review instead of applied. */
export async function recordHeldImport(
  db: Database,
  held: { fileName: string; source: SyncSource; mode: "full" | "partial"; note: string; fileKey: string | null; plan: SyncPlan | null; rowCount: number },
): Promise<number> {
  const [row] = await db
    .insert(inventorySyncs)
    .values({
      fileName: held.fileName.slice(0, 200) || "inventory",
      mode: held.mode,
      source: held.source,
      status: "held",
      note: held.note.slice(0, 1000),
      fileKey: held.fileKey,
      rowCount: held.rowCount,
      added: held.plan?.added.length ?? 0,
      updated: held.plan?.updated.length ?? 0,
      hidden: held.plan?.hidden.length ?? 0,
      unchanged: held.plan?.unchanged ?? 0,
    })
    .returning({ id: inventorySyncs.id });
  return row.id;
}

export async function getSync(db: Database, id: number): Promise<InventorySyncRow | null> {
  const [row] = await db.select().from(inventorySyncs).where(eq(inventorySyncs.id, id));
  return row ?? null;
}

export async function dismissHeldImport(db: Database, id: number, note: string): Promise<boolean> {
  const rows = await db
    .update(inventorySyncs)
    .set({ status: "dismissed", note })
    .where(sql`${inventorySyncs.id} = ${id} AND ${inventorySyncs.status} = 'held'`)
    .returning({ id: inventorySyncs.id });
  return rows.length > 0;
}
