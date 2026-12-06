import type { InventoryField } from "./columns.ts";
import { listingBlock, type Regulated } from "../compliance/rules.ts";
import { resolveImages, type ImageLibrary } from "./images.ts";
import type { InventoryIssue, InventoryRow } from "./sheet.ts";

/** The product fields a spreadsheet controls, as stored in the database. */
export type ProductRecord = {
  sku: string;
  name: string;
  categoryId: string;
  brand: string | null;
  description: string | null;
  priceCents: number | null;
  stock: number | null;
  status: "active" | "hidden";
  /** Listed, but shown as out of stock (with "notify me") until the flag is cleared. */
  outOfStock: boolean;
  imageRef: string | null;
  image: string | null;
  /** More photos after the main one. */
  gallery: string[];
  tags: string[];
  sortOrder: number;
  regulated: Regulated;
  fdaAuthorized: boolean | null;
  madeIn: string | null;
  /** Set when compliance rules keep the product off the website. */
  complianceNote: string | null;
};

export type ComparedField = Exclude<keyof ProductRecord, "sku" | "sortOrder" | "image" | "gallery" | "complianceNote">;

/** Fields whose change counts as an update. `image` follows `imageRef`, and order alone isn't an update. */
export const COMPARED_FIELDS: ComparedField[] = [
  "name",
  "categoryId",
  "brand",
  "description",
  "priceCents",
  "stock",
  "status",
  "outOfStock",
  "imageRef",
  "tags",
  "regulated",
  "fdaAuthorized",
  "madeIn",
];

export type FieldChange = {
  field: ComparedField | "image";
  from: ProductRecord[ComparedField] | null;
  to: ProductRecord[ComparedField] | null;
};

export type PlannedProduct = {
  row: number;
  sku: string;
  name: string;
  changes: FieldChange[];
};

export type SyncPlan = {
  mode: "full" | "partial";
  /** Products to insert or update: new, changed or moved in the featured order. */
  writes: ProductRecord[];
  added: PlannedProduct[];
  updated: PlannedProduct[];
  unchanged: number;
  /** Listed products that will be hidden because the sheet doesn't include them (full sync only). */
  hidden: { sku: string; name: string }[];
  /** Active products in the sheet that will have no photo. */
  withoutPhoto: { row: number; sku: string; name: string }[];
  issues: InventoryIssue[];
};

/** Optional sheet columns and the product field each one controls. */
const OPTIONAL_FIELDS = {
  brand: "brand",
  price: "priceCents",
  stock: "stock",
  status: "status",
  image: "imageRef",
  description: "description",
  tags: "tags",
  regulated: "regulated",
  fdaAuthorized: "fdaAuthorized",
  madeIn: "madeIn",
} as const satisfies Partial<Record<InventoryField, keyof ProductRecord>>;

type OptionalField = keyof typeof OPTIONAL_FIELDS;

/** Optional columns the sheet doesn't have; for existing products those fields are kept as they are. */
export function missingOptionalColumns(present: Iterable<InventoryField>): OptionalField[] {
  const have = new Set(present);
  return (Object.keys(OPTIONAL_FIELDS) as OptionalField[]).filter((field) => !have.has(field));
}

function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) return JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
  return (a ?? null) === (b ?? null);
}

/**
 * Works out what applying a sheet would do, without writing anything.
 *
 * A full sync treats the sheet as the complete product list: listed products
 * that are missing from it are hidden, and featured order follows row order. A
 * partial sync only touches the products in the sheet.
 */
export function planSync(
  existing: ProductRecord[],
  rows: InventoryRow[],
  library: ImageLibrary,
  { fullSync, columns, protectedSkus = [] }: { fullSync: boolean; columns?: Iterable<InventoryField>; protectedSkus?: string[] },
): SyncPlan {
  // A column that isn't in the file leaves that field alone on existing products,
  // so a short POS export (SKU, name, price, stock) can't wipe photos or descriptions.
  const keep = columns ? missingOptionalColumns(columns).map((field) => OPTIONAL_FIELDS[field]) : [];
  const plan: SyncPlan = {
    mode: fullSync ? "full" : "partial",
    writes: [],
    added: [],
    updated: [],
    unchanged: 0,
    hidden: [],
    withoutPhoto: [],
    issues: [],
  };

  // SKUs match regardless of letter case; an existing product keeps its original spelling.
  const bySku = new Map(existing.map((product) => [product.sku.toLowerCase(), product]));
  const inSheet = new Set<string>();
  let nextSortOrder = existing.reduce((max, product) => Math.max(max, product.sortOrder), -1) + 1;

  rows.forEach((row, index) => {
    const current = bySku.get(row.sku.toLowerCase());
    const sku = current?.sku ?? row.sku;
    inSheet.add(sku);
    const fields = { ...row };
    if (current) for (const key of keep) (fields as Record<string, unknown>)[key] = current[key];
    // The Status column also carries the out-of-stock flag.
    if (current && keep.includes("status")) fields.outOfStock = current.outOfStock;
    if (current && keep.includes("status") && current.status === "hidden") {
      plan.issues.push({
        level: "warning",
        row: row.row,
        sku,
        message: "This product is hidden and the file has no Status column, so it stays hidden. Add a Status column with Active to list it.",
      });
    }
    const photos = resolveImages(fields.imageRef, sku, library);
    for (const warning of photos.warnings) {
      plan.issues.push({ level: "warning", row: row.row, sku, column: "Image", message: warning });
    }

    const next: ProductRecord = {
      sku,
      name: fields.name,
      categoryId: fields.categoryId,
      brand: fields.brand,
      description: fields.description,
      priceCents: fields.priceCents,
      stock: fields.stock,
      status: fields.status,
      outOfStock: fields.outOfStock,
      imageRef: fields.imageRef,
      image: photos.images[0] ?? null,
      gallery: photos.images.slice(1),
      tags: fields.tags,
      sortOrder: fullSync ? index : current ? current.sortOrder : nextSortOrder++,
      regulated: fields.regulated,
      fdaAuthorized: fields.fdaAuthorized,
      madeIn: fields.madeIn,
      complianceNote: null,
    };
    // Compliance: products that may not be offered online stay hidden, whatever the sheet says.
    next.complianceNote = listingBlock(next);
    if (next.complianceNote) {
      if (fields.status === "active") {
        plan.issues.push({ level: "warning", row: row.row, sku, column: "Type", message: `Kept off the website. ${next.complianceNote}` });
      }
      next.status = "hidden";
    }

    if (next.status === "active" && !next.image) {
      plan.withoutPhoto.push({ row: row.row, sku, name: row.name });
    }

    if (!current) {
      plan.writes.push(next);
      plan.added.push({ row: row.row, sku, name: row.name, changes: [] });
      return;
    }

    const changes: FieldChange[] = COMPARED_FIELDS.filter((field) => !sameValue(current[field], next[field])).map((field) => ({
      field,
      from: current[field],
      to: next[field],
    }));
    // A photo uploaded or removed since the last sync changes the image without changing the sheet.
    if (!changes.some((change) => change.field === "imageRef") && (!sameValue(current.image, next.image) || !sameValue(current.gallery, next.gallery))) {
      changes.push({ field: "image", from: current.image, to: next.image });
    }

    if (changes.length) plan.updated.push({ row: row.row, sku, name: row.name, changes });
    else plan.unchanged++;
    if (changes.length || current.sortOrder !== next.sortOrder || current.complianceNote !== next.complianceNote) plan.writes.push(next);
  });

  if (fullSync) {
    // Products on rows that had errors are in the file, so they aren't hidden.
    const keep = new Set(protectedSkus.map((sku) => sku.toLowerCase()));
    for (const product of existing) {
      if (!inSheet.has(product.sku) && !keep.has(product.sku.toLowerCase()) && product.status === "active") {
        plan.hidden.push({ sku: product.sku, name: product.name });
      }
    }
  }

  return plan;
}
