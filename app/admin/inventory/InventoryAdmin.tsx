"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { catalogCategories } from "../../(shop)/catalog/catalog-data.ts";
import { REGULATED_LABELS, type Regulated } from "../../../backend/compliance/rules.ts";
import type { FieldChange, ProductRecord } from "../../../backend/inventory/plan.ts";
import type { SyncPreview } from "../../../backend/inventory/service.ts";
import type { Cell, InventoryIssue } from "../../../backend/inventory/sheet.ts";
import type { AppliedSync } from "../../../backend/inventory/store.ts";
import type { InventorySyncRow } from "../../../backend/db/schema.ts";
import type { Photo } from "../../../backend/media/photos.ts";
import { FileProblem, downloadInventoryWorkbook, preparePhoto, readInventoryFile } from "./workbook.ts";

type ColumnHelp = { header: string; required: boolean; help: string };

type Inventory = { products: ProductRecord[]; syncs: InventorySyncRow[] };

type SheetState = {
  fileName: string;
  cells: Cell[][];
  preview: SyncPreview | null;
  /** When reviewing an automatic import that was held. */
  heldImportId?: number | null;
};

type CategoryOption = { id: string; name: string };

type Upload = { id: number; name: string; status: "working" | "done" | "error"; message?: string };

const LIST_LIMIT = 60;
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const categoryNames = new Map(catalogCategories.map((category) => [category.id, category.name]));
const fieldLabels: Record<FieldChange["field"], string> = {
  name: "Name",
  categoryId: "Category",
  brand: "Brand",
  description: "Description",
  priceCents: "Price",
  stock: "Stock",
  status: "Status",
  outOfStock: "Out of stock",
  imageRef: "Image",
  image: "Photo",
  tags: "Tags",
  regulated: "Type",
  fdaAuthorized: "FDA authorized",
  madeIn: "Made in",
};

class ApiError extends Error {}

/** Calls an admin API route; a lapsed session sends the browser back to sign-in. */
async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, headers: { accept: "application/json", ...init?.headers } });
  if (response.status === 401) {
    window.location.assign("/admin/login");
    throw new ApiError("Your session has ended. Sign in again.");
  }
  if (response.status === 204) return undefined as T;
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new ApiError(body.error ?? `The server answered ${response.status}.`);
  return body as T;
}

function formatValue(field: FieldChange["field"], value: unknown): string {
  if (value == null || value === "" || (Array.isArray(value) && value.length === 0)) return "—";
  if (field === "priceCents") return money.format(Number(value) / 100);
  if (field === "categoryId") return categoryNames.get(String(value)) ?? String(value);
  if (field === "status") return value === "hidden" ? "Hidden" : "Active";
  if (field === "regulated") return REGULATED_LABELS[value as Regulated] ?? String(value);
  if (field === "fdaAuthorized") return value ? "Yes" : "No";
  if (field === "image") return String(value).split("/").pop() ?? String(value);
  if (Array.isArray(value)) return value.join(", ");
  return String(value);
}

function formatDate(value: string): string {
  // D1 stores CURRENT_TIMESTAMP as UTC "YYYY-MM-DD HH:MM:SS".
  const date = new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function plural(count: number, one: string, many = `${one}s`) {
  return `${count.toLocaleString()} ${count === 1 ? one : many}`;
}

function DropZone({ accept, multiple, onFiles, children }: {
  accept: string;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
  children: ReactNode;
}) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    const files = [...event.dataTransfer.files];
    if (files.length) onFiles(multiple ? files : files.slice(0, 1));
  };
  return (
    <label
      className={`admin-drop${over ? " is-over" : ""}`}
      onDragOver={(event) => { event.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
    >
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple={multiple}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
      {children}
    </label>
  );
}

function More({ total, shown }: { total: number; shown: number }) {
  return total > shown ? <li className="admin-more">…and {(total - shown).toLocaleString()} more</li> : null;
}

function IssueList({ issues, total }: { issues: InventoryIssue[]; total: number }) {
  return (
    <div className="admin-table-wrap">
      <table className="admin-table">
        <thead><tr><th>Row</th><th>SKU</th><th>Column</th><th>Problem</th></tr></thead>
        <tbody>
          {issues.map((issue, index) => (
            <tr key={index} className={issue.level === "error" ? "is-error" : "is-warning"}>
              <td>{issue.row ?? "—"}</td>
              <td>{issue.sku ?? "—"}</td>
              <td>{issue.column ?? "—"}</td>
              <td>{issue.level === "error" ? "⛔ " : "⚠️ "}{issue.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {total > issues.length && <p className="admin-muted">Showing the first {issues.length} of {total.toLocaleString()}.</p>}
    </div>
  );
}

function DepartmentMapper({ departments, onSaved }: { departments: SyncPreview["unmappedDepartments"]; onSaved: () => void }) {
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const ready = departments.every(({ department }) => choices[department] !== undefined && choices[department] !== "");

  async function save() {
    setSaving(true);
    setError("");
    try {
      await api("/api/admin/departments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mappings: departments.map(({ department }) => ({ department, categoryId: choices[department] === "none" ? null : choices[department] })),
        }),
      });
      onSaved();
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="admin-mapper">
      <h4>Map your POS departments</h4>
      <p className="admin-muted">These departments aren’t site categories yet. Choose where each one goes; this is remembered for future imports.</p>
      <table className="admin-table">
        <thead><tr><th>Department</th><th>Items</th><th>Show online as</th></tr></thead>
        <tbody>
          {departments.map(({ department, count }) => (
            <tr key={department}>
              <td><b>{department}</b></td>
              <td>{count}</td>
              <td>
                <select value={choices[department] ?? ""} onChange={(event) => setChoices({ ...choices, [department]: event.target.value })}>
                  <option value="" disabled>Choose…</option>
                  {catalogCategories.map((category: CategoryOption) => <option key={category.id} value={category.id}>{category.name}</option>)}
                  <option value="none">Don’t list online</option>
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {error && <p className="admin-alert admin-alert--error">{error}</p>}
      <button className="admin-button admin-button--primary" type="button" disabled={!ready || saving} onClick={save}>
        {saving ? "Saving…" : "Save and check again"}
      </button>
    </div>
  );
}

function PreviewPanel({ preview, applying, onApply, onCancel, onMappingsSaved }: {
  preview: SyncPreview;
  applying: boolean;
  onApply: () => void;
  onCancel: () => void;
  onMappingsSaved: () => void;
}) {
  const { counts } = preview;
  const changeCount = counts.added + counts.updated + counts.hidden;
  const issues = [...preview.issues].sort((a, b) => Number(a.level === "warning") - Number(b.level === "warning"));

  return (
    <section className="admin-preview" aria-labelledby="preview-title">
      <h3 id="preview-title">Review changes in {preview.fileName}</h3>
      <dl className="admin-stats">
        <div><dt>New</dt><dd>{counts.added}</dd></div>
        <div><dt>Updated</dt><dd>{counts.updated}</dd></div>
        <div><dt>Unchanged</dt><dd>{counts.unchanged}</dd></div>
        <div className={counts.hidden ? "is-warning" : ""}><dt>Will be hidden</dt><dd>{counts.hidden}</dd></div>
        <div className={counts.errors ? "is-error" : ""}><dt>Problems</dt><dd>{counts.errors}</dd></div>
        <div><dt>Warnings</dt><dd>{counts.warnings}</dd></div>
      </dl>

      {counts.errors > 0 && (
        <p className="admin-alert admin-alert--error" role="alert">
          Fix the {plural(counts.errors, "problem")} below in your spreadsheet, then upload it again. Nothing has been changed.
        </p>
      )}
      {preview.unmappedDepartments.length > 0 && <DepartmentMapper departments={preview.unmappedDepartments} onSaved={onMappingsSaved} />}
      {preview.skipped.length > 0 && (
        <p className="admin-muted">Not listed online (by your department mapping): {preview.skipped.map(({ department, count }) => `${department} (${count})`).join(", ")}.</p>
      )}
      {preview.ignoredColumns.length > 0 && (
        <p className="admin-muted">Ignored columns (not used by the shop): {preview.ignoredColumns.join(", ")}.</p>
      )}
      {preview.keptColumns.length > 0 && preview.canApply && (
        <p className="admin-muted">Not in this file, so kept as they are for existing products: {preview.keptColumns.join(", ")}.</p>
      )}
      {issues.length > 0 && <IssueList issues={issues} total={counts.errors + counts.warnings} />}

      {counts.hidden > 0 && (
        <details open={counts.hidden <= 10}>
          <summary>{plural(counts.hidden, "listed product")} not in this file will be hidden from the catalog</summary>
          <ul className="admin-list">
            {preview.hidden.slice(0, LIST_LIMIT).map((product) => <li key={product.sku}><code>{product.sku}</code> {product.name}</li>)}
            <More total={counts.hidden} shown={Math.min(LIST_LIMIT, preview.hidden.length)} />
          </ul>
        </details>
      )}
      {counts.added > 0 && (
        <details>
          <summary>{plural(counts.added, "new product")}</summary>
          <ul className="admin-list">
            {preview.added.slice(0, LIST_LIMIT).map((product) => <li key={product.sku}><code>{product.sku}</code> {product.name}</li>)}
            <More total={counts.added} shown={Math.min(LIST_LIMIT, preview.added.length)} />
          </ul>
        </details>
      )}
      {counts.updated > 0 && (
        <details open={counts.updated <= 10}>
          <summary>{plural(counts.updated, "updated product")}</summary>
          <ul className="admin-list">
            {preview.updated.slice(0, LIST_LIMIT).map((product) => (
              <li key={product.sku}>
                <code>{product.sku}</code> {product.name}
                <span className="admin-changes">
                  {product.changes.map((change) => (
                    <span key={change.field}>
                      {fieldLabels[change.field]}: <s>{formatValue(change.field, change.from)}</s> → <b>{formatValue(change.field, change.to)}</b>
                    </span>
                  ))}
                </span>
              </li>
            ))}
            <More total={counts.updated} shown={Math.min(LIST_LIMIT, preview.updated.length)} />
          </ul>
        </details>
      )}
      {counts.withoutPhoto > 0 && (
        <details>
          <summary>{plural(counts.withoutPhoto, "listed product")} will have no photo</summary>
          <p className="admin-muted">Upload photos named after the SKU (for example <code>{preview.withoutPhoto[0]?.sku}.jpg</code>) and they&apos;re matched automatically.</p>
          <ul className="admin-list">
            {preview.withoutPhoto.slice(0, LIST_LIMIT).map((product) => <li key={product.sku}><code>{product.sku}</code> {product.name}</li>)}
            <More total={counts.withoutPhoto} shown={Math.min(LIST_LIMIT, preview.withoutPhoto.length)} />
          </ul>
        </details>
      )}

      <div className="admin-actions">
        <button
          className="admin-button admin-button--primary"
          type="button"
          disabled={!preview.canApply || changeCount === 0 || applying}
          onClick={onApply}
        >
          {applying ? "Saving…" : !preview.canApply ? "Fix the problems to continue" : changeCount === 0 ? "Nothing to change" : `Apply ${plural(changeCount, "change")}`}
        </button>
        <button className="admin-button" type="button" onClick={onCancel} disabled={applying}>Cancel</button>
      </div>
    </section>
  );
}

export default function InventoryAdmin({ columns }: { columns: ColumnHelp[] }) {
  const [inventory, setInventory] = useState<Inventory | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [loadError, setLoadError] = useState("");
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [fullSync, setFullSync] = useState(true);
  const [busy, setBusy] = useState<"" | "reading" | "checking" | "applying" | "exporting">("");
  const [syncError, setSyncError] = useState("");
  const [result, setResult] = useState<AppliedSync | null>(null);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [photoFilter, setPhotoFilter] = useState("");
  const [photoLimit, setPhotoLimit] = useState(48);
  const uploadId = useRef(0);

  const refresh = useCallback(async () => {
    try {
      const [nextInventory, nextPhotos] = await Promise.all([
        api<Inventory>("/api/admin/inventory"),
        api<{ photos: Photo[] }>("/api/admin/photos"),
      ]);
      setInventory(nextInventory);
      setPhotos(nextPhotos.photos);
      setLoadError("");
    } catch (error) {
      setLoadError((error as Error).message);
    }
  }, []);

  useEffect(() => {
    // Load once the page is on screen; refresh() only sets state after its requests finish.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  const stats = useMemo(() => {
    const products = inventory?.products ?? [];
    const listed = products.filter((product) => product.status === "active");
    return {
      listed: listed.length,
      hidden: products.length - listed.length,
      soldOut: listed.filter((product) => product.stock === 0).length,
      noPhoto: listed.filter((product) => !product.image).length,
    };
  }, [inventory]);

  const photoUsage = useMemo(() => {
    const usage = new Map<string, number>();
    for (const product of inventory?.products ?? []) {
      if (product.image) usage.set(product.image, (usage.get(product.image) ?? 0) + 1);
    }
    return usage;
  }, [inventory]);

  async function check(nextSheet: Omit<SheetState, "preview">, nextFullSync: boolean) {
    setBusy("checking");
    setSyncError("");
    try {
      const preview = await api<SyncPreview>("/api/admin/inventory/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fileName: nextSheet.fileName, fullSync: nextFullSync, cells: nextSheet.cells, heldImportId: nextSheet.heldImportId ?? null }),
      });
      setSheet({ ...nextSheet, preview });
    } catch (error) {
      setSheet(null);
      setSyncError((error as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function chooseSheet(file: File) {
    setResult(null);
    setSyncError("");
    setSheet(null);
    setBusy("reading");
    try {
      const { cells } = await readInventoryFile(file);
      await check({ fileName: file.name, cells }, fullSync);
    } catch (error) {
      setBusy("");
      setSyncError(error instanceof FileProblem || error instanceof ApiError ? error.message : "That file couldn't be read.");
    }
  }

  async function reviewHeld(id: number) {
    setResult(null);
    setSyncError("");
    setBusy("reading");
    try {
      const held = await api<{ fileName: string; cells: Cell[][] }>(`/api/admin/inventory/imports/${id}`);
      await check({ fileName: held.fileName, cells: held.cells, heldImportId: id }, fullSync);
      document.getElementById("sync-title")?.scrollIntoView({ behavior: "smooth" });
    } catch (error) {
      setBusy("");
      setSyncError((error as Error).message);
    }
  }

  async function dismissHeld(id: number) {
    if (!window.confirm("Dismiss this import? Nothing from it will be applied.")) return;
    try {
      await api(`/api/admin/inventory/imports/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "dismiss" }) });
      await refresh();
    } catch (error) {
      setLoadError((error as Error).message);
    }
  }

  function changeMode(nextFullSync: boolean) {
    setFullSync(nextFullSync);
    if (sheet) void check(sheet, nextFullSync);
  }

  async function apply() {
    if (!sheet) return;
    setBusy("applying");
    setSyncError("");
    try {
      const applied = await api<AppliedSync>("/api/admin/inventory/apply", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fileName: sheet.fileName, fullSync, cells: sheet.cells, heldImportId: sheet.heldImportId ?? null }),
      });
      setResult(applied);
      setSheet(null);
      await refresh();
    } catch (error) {
      setSyncError((error as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function exportWorkbook(blank: boolean) {
    setBusy("exporting");
    try {
      const products = blank ? null : (await api<Inventory>("/api/admin/inventory")).products;
      const date = new Date().toISOString().slice(0, 10);
      await downloadInventoryWorkbook(products, blank ? "inventory-template.xlsx" : `inventory-${date}.xlsx`);
    } catch (error) {
      setSyncError((error as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function uploadPhotos(files: File[]) {
    const queue = files.map((file) => ({ file, id: ++uploadId.current }));
    // Built now: the workers below empty `queue` before React runs the state update.
    const started: Upload[] = queue.map(({ file, id }) => ({ id, name: file.name, status: "working" }));
    setUploads((current) => [...started, ...current.filter((upload) => upload.status !== "done")]);
    const update = (id: number, patch: Partial<Upload>) =>
      setUploads((current) => current.map((upload) => (upload.id === id ? { ...upload, ...patch } : upload)));

    // Three uploads at a time.
    const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
      for (let item = queue.shift(); item; item = queue.shift()) {
        try {
          const prepared = await preparePhoto(item.file);
          const form = new FormData();
          form.append("file", prepared);
          const { photo } = await api<{ photo: Photo }>("/api/admin/photos", { method: "POST", body: form });
          update(item.id, { status: "done", message: `Saved as ${photo.name}` });
        } catch (error) {
          update(item.id, { status: "error", message: (error as Error).message });
        }
      }
    });
    await Promise.all(workers);
    await relinkAndRefresh();
  }

  async function relinkAndRefresh() {
    try {
      await api("/api/admin/inventory/relink", { method: "POST" });
    } catch (error) {
      setLoadError((error as Error).message);
    }
    await refresh();
  }

  async function removePhoto(photo: Photo) {
    const used = photoUsage.get(photo.url) ?? 0;
    const warning = used ? ` ${plural(used, "product uses", "products use")} it and will show no photo.` : "";
    if (!window.confirm(`Delete ${photo.name}?${warning}`)) return;
    try {
      await api(`/api/admin/photos?key=${encodeURIComponent(photo.key)}`, { method: "DELETE" });
      await relinkAndRefresh();
    } catch (error) {
      setLoadError((error as Error).message);
    }
  }

  const filteredPhotos = photos.filter((photo) => photo.name.includes(photoFilter.trim().toLowerCase()));
  const lastSync = inventory?.syncs[0];

  return (
    <div className="admin-body">
      {loadError && <p className="admin-alert admin-alert--error" role="alert">{loadError}</p>}

      <dl className="admin-stats admin-overview" aria-label="Catalog overview">
        <div><dt>Listed products</dt><dd>{inventory ? stats.listed.toLocaleString() : "…"}</dd></div>
        <div><dt>Hidden</dt><dd>{inventory ? stats.hidden.toLocaleString() : "…"}</dd></div>
        <div className={stats.soldOut ? "is-warning" : ""}><dt>Sold out</dt><dd>{inventory ? stats.soldOut : "…"}</dd></div>
        <div className={stats.noPhoto ? "is-warning" : ""}><dt>Without photo</dt><dd>{inventory ? stats.noPhoto : "…"}</dd></div>
        <div><dt>Last update</dt><dd className="admin-small">{lastSync ? formatDate(lastSync.createdAt) : inventory ? "Never" : "…"}</dd></div>
      </dl>

      {inventory?.syncs.filter((sync) => sync.status === "held").map((sync) => (
        <div key={sync.id} className="admin-alert admin-alert--error admin-held" role="alert">
          <div>
            <b>An automatic import needs review</b> ({sync.source === "email" ? "emailed report" : "import URL"} · {sync.fileName} · {formatDate(sync.createdAt)})
            <p>{sync.note}</p>
          </div>
          <div className="admin-actions">
            {sync.fileKey && <button className="admin-button admin-button--primary" type="button" onClick={() => reviewHeld(sync.id)}>Review</button>}
            <button className="admin-button" type="button" onClick={() => dismissHeld(sync.id)}>Dismiss</button>
          </div>
        </div>
      ))}

      <section className="admin-card" aria-labelledby="sync-title">
        <h2 id="sync-title">Update inventory from Excel</h2>
        <ol className="admin-steps">
          <li>
            <strong>Download your inventory.</strong> It opens in Excel or Google Sheets with every product, its price, stock and photo.
            <div className="admin-actions">
              <button className="admin-button" type="button" onClick={() => exportWorkbook(false)} disabled={busy !== ""}>
                {busy === "exporting" ? "Preparing…" : "Download current inventory (.xlsx)"}
              </button>
              <button className="admin-button admin-button--quiet" type="button" onClick={() => exportWorkbook(true)} disabled={busy !== ""}>
                Blank template
              </button>
            </div>
          </li>
          <li><strong>Edit it.</strong> Change prices and stock, add rows for new products, or delete rows for products you no longer sell.</li>
          <li>
            <strong>Upload it here.</strong> You&apos;ll see every change before anything is saved.
            <label className="admin-check">
              <input type="checkbox" checked={fullSync} onChange={(event) => changeMode(event.target.checked)} disabled={busy !== ""} />
              <span>
                This file is my <b>complete</b> product list. Hide products that aren&apos;t in it.
                <small>Untick to update only the products in the file, such as a stock count for one category.</small>
              </span>
            </label>
            <DropZone accept=".xlsx,.xlsm,.csv" onFiles={([file]) => chooseSheet(file)}>
              <b>{busy === "reading" ? "Reading file…" : busy === "checking" ? "Checking…" : "Choose a spreadsheet"}</b>
              <span>or drag it here · Excel (.xlsx) or CSV</span>
            </DropZone>
          </li>
        </ol>

        {syncError && <p className="admin-alert admin-alert--error" role="alert">{syncError}</p>}
        {result && (
          <p className="admin-alert admin-alert--success" role="status">
            Inventory updated: {result.added} new, {result.updated} updated, {result.hidden} hidden, {result.unchanged} unchanged. The catalog shows the changes now.
          </p>
        )}
        {sheet?.preview && (
          <PreviewPanel
            preview={sheet.preview}
            applying={busy === "applying"}
            onApply={apply}
            onCancel={() => setSheet(null)}
            onMappingsSaved={() => void check(sheet, fullSync)}
          />
        )}

        <details className="admin-help">
          <summary>Spreadsheet columns</summary>
          <table className="admin-table">
            <tbody>
              {columns.map((column) => (
                <tr key={column.header}>
                  <th scope="row">{column.header}{column.required && <span className="admin-required"> required</span>}</th>
                  <td>{column.help}</td>
                </tr>
              ))}
              <tr>
                <th scope="row">Categories</th>
                <td>{catalogCategories.map((category) => category.name).join(" · ")}</td>
              </tr>
            </tbody>
          </table>
        </details>

        {inventory && inventory.syncs.length > 0 && (
          <details className="admin-help">
            <summary>Recent updates</summary>
            <table className="admin-table">
              <thead><tr><th>When</th><th>File</th><th>From</th><th>Type</th><th>Result</th><th>New</th><th>Updated</th><th>Hidden</th></tr></thead>
              <tbody>
                {inventory.syncs.map((sync) => (
                  <tr key={sync.id}>
                    <td>{formatDate(sync.createdAt)}</td>
                    <td>{sync.fileName}</td>
                    <td>{{ upload: "Upload", email: "Email", api: "Import URL" }[sync.source]}</td>
                    <td>{sync.mode === "full" ? "Full list" : "Partial"}</td>
                    <td title={sync.note ?? ""}>{{ applied: "Applied", held: "Held for review", dismissed: sync.note ?? "Dismissed" }[sync.status]}</td>
                    <td>{sync.added}</td>
                    <td>{sync.updated}</td>
                    <td>{sync.hidden}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
      </section>

      <section className="admin-card" aria-labelledby="photos-title">
        <h2 id="photos-title">Photos</h2>
        <p className="admin-muted">
          The easiest way: name each photo after its product&apos;s SKU (like <code>GB-PULSE-MINT.jpg</code>) and it&apos;s matched
          automatically. Or type a photo&apos;s file name, or any https:// link (Google Drive and Dropbox links work), in the sheet&apos;s Image column.
          Photos are resized to 1600px before uploading. A photo with the same name replaces the old one.
        </p>
        <DropZone accept="image/jpeg,image/png,image/webp,image/avif,image/gif" multiple onFiles={uploadPhotos}>
          <b>Choose photos</b>
          <span>or drag them here · JPG, PNG, WebP, GIF · many at once</span>
        </DropZone>

        {uploads.length > 0 && (
          <ul className="admin-uploads" aria-live="polite">
            {uploads.map((upload) => (
              <li key={upload.id} className={`is-${upload.status}`}>
                <span>{upload.name}</span>
                <small>{upload.status === "working" ? "Uploading…" : upload.message}</small>
              </li>
            ))}
          </ul>
        )}

        <div className="admin-photo-bar">
          <strong>{plural(photos.length, "photo")}</strong>
          <label className="admin-field admin-field--inline">
            <span className="sr-only">Filter photos</span>
            <input type="search" placeholder="Filter by name" value={photoFilter} onChange={(event) => setPhotoFilter(event.target.value)} />
          </label>
        </div>
        <ul className="admin-photos">
          {filteredPhotos.slice(0, photoLimit).map((photo) => {
            const used = photoUsage.get(photo.url) ?? 0;
            return (
              <li key={photo.key}>
                <img src={photo.url} alt="" loading="lazy" />
                <code title={photo.name}>{photo.name}</code>
                <small className={used ? "" : "is-unused"}>{used ? `Used by ${plural(used, "product")}` : "Not used yet"}</small>
                <div>
                  <button type="button" className="admin-link" onClick={() => navigator.clipboard?.writeText(photo.name)}>Copy name</button>
                  <button type="button" className="admin-link admin-link--danger" onClick={() => removePhoto(photo)}>Delete</button>
                </div>
              </li>
            );
          })}
        </ul>
        {filteredPhotos.length > photoLimit && (
          <button className="admin-button" type="button" onClick={() => setPhotoLimit((limit) => limit + 96)}>
            Show more ({filteredPhotos.length - photoLimit} left)
          </button>
        )}
      </section>
    </div>
  );
}
