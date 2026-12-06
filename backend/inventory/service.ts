import { env } from "cloudflare:workers";
import bundledPhotoNames from "virtual:static-catalog-images";
import { getDb } from "../db/index.ts";
import { loadDepartmentMap } from "./departments.ts";
import { listPhotos } from "../media/photos.ts";
import type { InventoryField } from "./columns.ts";
import { buildImageLibrary, type ImageLibrary } from "./images.ts";
import { INVENTORY_COLUMNS } from "./columns.ts";
import { missingOptionalColumns, planSync, type SyncPlan } from "./plan.ts";
import { MAX_ROWS, parseInventorySheet, type Cell, type InventoryIssue, type ParsedSheet } from "./sheet.ts";
import { applySyncPlan, dismissHeldImport, loadProductRecords, type AppliedSync } from "./store.ts";

/** What the browser sends: the sheet's cells and how to apply them. */
export type SyncRequest = {
  fileName: string;
  fullSync: boolean;
  cells: Cell[][];
  /** Set when applying an automatic import that was held for review. */
  heldImportId: number | null;
};

export class BadRequest extends Error {}

const MAX_CELLS_PER_ROW = 100;
const MAX_CELL_LENGTH = 5_000;
/** How many entries of each list the preview sends back; counts are always exact. */
const PREVIEW_LIMIT = 300;

function isCell(value: unknown): value is Cell {
  if (value === null || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  return typeof value === "string" && value.length <= MAX_CELL_LENGTH;
}

/** Validates an untrusted request body. */
export function readSyncRequest(body: unknown): SyncRequest {
  if (!body || typeof body !== "object") throw new BadRequest("Expected a JSON object.");
  const { fileName, fullSync, cells, heldImportId } = body as Record<string, unknown>;
  if (!Array.isArray(cells) || cells.length > MAX_ROWS + 20) throw new BadRequest(`Send at most ${MAX_ROWS} rows.`);
  for (const row of cells) {
    if (!Array.isArray(row) || row.length > MAX_CELLS_PER_ROW || !row.every(isCell)) {
      throw new BadRequest("The sheet contains a cell this importer can't read.");
    }
  }
  return {
    fileName: typeof fileName === "string" ? fileName.slice(0, 200) : "inventory",
    fullSync: fullSync === true,
    cells: cells as Cell[][],
    heldImportId: Number.isInteger(heldImportId) ? (heldImportId as number) : null,
  };
}

/** Uploaded photos (R2) plus photos bundled in public/images/catalog. */
export async function loadImageLibrary(): Promise<ImageLibrary> {
  const uploaded = env.MEDIA ? (await listPhotos(env.MEDIA)).map((photo) => photo.key) : [];
  return buildImageLibrary(uploaded, bundledPhotoNames);
}

export type SyncPreview = {
  fileName: string;
  mode: SyncPlan["mode"];
  canApply: boolean;
  counts: {
    rows: number;
    added: number;
    updated: number;
    unchanged: number;
    hidden: number;
    withoutPhoto: number;
    errors: number;
    warnings: number;
  };
  added: SyncPlan["added"];
  updated: SyncPlan["updated"];
  hidden: SyncPlan["hidden"];
  withoutPhoto: SyncPlan["withoutPhoto"];
  issues: InventoryIssue[];
  columns: ParsedSheet["columns"];
  ignoredColumns: string[];
  unmappedDepartments: ParsedSheet["unmappedDepartments"];
  skipped: ParsedSheet["skipped"];
  /** Headers of optional columns missing from the file; those fields are kept as they are. */
  keptColumns: string[];
};

async function prepare(request: SyncRequest): Promise<{ parsed: ParsedSheet; plan: SyncPlan | null; issues: InventoryIssue[] }> {
  const db = getDb();
  const parsed = parseInventorySheet(request.cells, { departments: await loadDepartmentMap(db) });
  if (parsed.issues.some((issue) => issue.level === "error")) {
    return { parsed, plan: null, issues: parsed.issues };
  }
  const [existing, library] = await Promise.all([loadProductRecords(db), loadImageLibrary()]);
  const plan = planSync(existing, parsed.rows, library, {
    fullSync: request.fullSync,
    columns: Object.keys(parsed.columns) as InventoryField[],
  });
  const issues = [...parsed.issues, ...plan.issues].sort((a, b) => (a.row ?? 0) - (b.row ?? 0));
  return { parsed, plan, issues };
}

/** Everything the admin page shows before a sync is applied. Writes nothing. */
export async function previewSync(request: SyncRequest): Promise<SyncPreview> {
  const { parsed, plan, issues } = await prepare(request);
  const errors = issues.filter((issue) => issue.level === "error").length;
  return {
    fileName: request.fileName,
    mode: request.fullSync ? "full" : "partial",
    canApply: plan !== null && errors === 0,
    counts: {
      rows: parsed.rows.length,
      added: plan?.added.length ?? 0,
      updated: plan?.updated.length ?? 0,
      unchanged: plan?.unchanged ?? 0,
      hidden: plan?.hidden.length ?? 0,
      withoutPhoto: plan?.withoutPhoto.length ?? 0,
      errors,
      warnings: issues.length - errors,
    },
    added: plan?.added.slice(0, PREVIEW_LIMIT) ?? [],
    updated: plan?.updated.slice(0, PREVIEW_LIMIT) ?? [],
    hidden: plan?.hidden.slice(0, PREVIEW_LIMIT) ?? [],
    withoutPhoto: plan?.withoutPhoto.slice(0, PREVIEW_LIMIT) ?? [],
    issues: issues.slice(0, PREVIEW_LIMIT),
    columns: parsed.columns,
    ignoredColumns: parsed.ignoredColumns,
    unmappedDepartments: parsed.unmappedDepartments,
    skipped: parsed.skipped,
    keptColumns: missingOptionalColumns(Object.keys(parsed.columns) as InventoryField[]).map(
      (field) => INVENTORY_COLUMNS.find((column) => column.field === field)?.header ?? field,
    ),
  };
}

/**
 * Re-plans against the database as it is now (it may have changed since the
 * preview) and applies the result. Refuses a sheet with errors.
 */
export async function applySync(request: SyncRequest): Promise<AppliedSync> {
  const { plan, issues } = await prepare(request);
  const errors = issues.filter((issue) => issue.level === "error");
  if (!plan || errors.length) throw new BadRequest(`The sheet has ${errors.length} problem(s) to fix first.`);
  const db = getDb();
  const applied = await applySyncPlan(db, plan, request.fileName);
  if (request.heldImportId) await dismissHeldImport(db, request.heldImportId, "Reviewed and applied");
  return applied;
}
