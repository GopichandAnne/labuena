import type { Database } from "../db/index.ts";
import type { ImportSettings } from "../settings/store.ts";
import type { InventoryField } from "./columns.ts";
import { loadDepartmentMap } from "./departments.ts";
import type { ImageLibrary } from "./images.ts";
import { planSync } from "./plan.ts";
import { parseInventorySheet, type Cell } from "./sheet.ts";
import { applySyncPlan, loadProductRecords, recordHeldImport, type SyncSource } from "./store.ts";

export type AutoImportResult =
  | { status: "applied"; added: number; updated: number; hidden: number; unchanged: number; note: string | null }
  | { status: "held"; reason: string; importId: number };

/** Share of rows that may have problems before an automatic import is held. */
export const MAX_ERROR_ROW_SHARE = 0.02;

export type AutoImportDeps = {
  library: ImageLibrary;
  /** Saves the parsed cells for later review and returns a storage key (null if storage isn't available). */
  saveForReview: (fileName: string, cells: Cell[][]) => Promise<string | null>;
};

/**
 * Imports an inventory report without a person reviewing it first, unless it
 * looks wrong. It is held for review (and changes nothing) when:
 * - the file isn't recognized (no SKU/Name/Category columns, no rows)
 * - it has departments that aren't mapped to a category yet
 * - more than 2% of its rows have problems
 * - it would hide more than the configured share of listed products
 * Otherwise good rows are applied; rows with problems are left as they were.
 */
export async function autoImport(
  db: Database,
  input: { fileName: string; cells: Cell[][]; source: Exclude<SyncSource, "upload"> },
  settings: ImportSettings,
  deps: AutoImportDeps,
): Promise<AutoImportResult> {
  const mode = settings.mode;
  const parsed = parseInventorySheet(input.cells, { departments: await loadDepartmentMap(db) });
  const errorRows = new Set(parsed.issues.filter((issue) => issue.level === "error" && issue.row).map((issue) => issue.row));
  const fileErrors = parsed.issues.filter((issue) => issue.level === "error" && !issue.row);
  const rowCount = parsed.rows.length + errorRows.size;

  const hold = async (reason: string, plan: ReturnType<typeof planSync> | null) => {
    const fileKey = await deps.saveForReview(input.fileName, input.cells);
    const importId = await recordHeldImport(db, { fileName: input.fileName, source: input.source, mode, note: reason, fileKey, plan, rowCount });
    console.warn(`Inventory import from ${input.source} held for review: ${reason}`);
    return { status: "held" as const, reason, importId };
  };

  if (fileErrors.length) return hold(fileErrors.map((issue) => issue.message).join(" "), null);
  if (parsed.unmappedDepartments.length) {
    const list = parsed.unmappedDepartments.map(({ department, count }) => `${department} (${count})`).join(", ");
    return hold(`Map these departments to a category (or “don't list online”) first: ${list}.`, null);
  }
  if (errorRows.size > Math.max(1, rowCount * MAX_ERROR_ROW_SHARE)) {
    return hold(`${errorRows.size} of ${rowCount} rows have problems.`, null);
  }

  const existing = await loadProductRecords(db);
  const plan = planSync(existing, parsed.rows, deps.library, {
    fullSync: mode === "full",
    columns: Object.keys(parsed.columns) as InventoryField[],
    protectedSkus: parsed.errorSkus,
  });
  const listed = existing.filter((product) => product.status === "active").length;
  if (listed > 0 && (plan.hidden.length / listed) * 100 > settings.maxHiddenPercent) {
    return hold(`It would hide ${plan.hidden.length} of ${listed} listed products (limit ${settings.maxHiddenPercent}%).`, plan);
  }

  const notes = [
    errorRows.size ? `${errorRows.size} row(s) with problems were left unchanged.` : "",
    parsed.skipped.length ? `Skipped departments not listed online: ${parsed.skipped.map(({ department, count }) => `${department} (${count})`).join(", ")}.` : "",
  ].filter(Boolean);
  const note = notes.join(" ") || null;
  const applied = await applySyncPlan(db, plan, input.fileName, { source: input.source, note });
  return { status: "applied", ...applied, note };
}
