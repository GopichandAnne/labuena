// Runs in the browser only: reads and writes spreadsheets and prepares photos
// before upload, so the Worker never spends CPU time on file formats.
import { catalogCategories } from "../../(shop)/catalog/catalog-data.ts";
import { INVENTORY_COLUMNS, INVENTORY_SHEET_NAME } from "../../../backend/inventory/columns.ts";
import { parseCsv } from "../../../backend/inventory/csv.ts";
import type { ProductRecord } from "../../../backend/inventory/plan.ts";
import type { Cell } from "../../../backend/inventory/sheet.ts";

export type SheetFile = { cells: Cell[][]; sheetName: string };

export class FileProblem extends Error {}

function toCell(value: unknown): Cell {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  return String(value);
}

/** Reads the "Inventory" sheet (or the first sheet) of an .xlsx file, or a .csv file. */
export async function readInventoryFile(file: File): Promise<SheetFile> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".csv") || name.endsWith(".tsv") || name.endsWith(".txt")) {
    return { cells: parseCsv(await file.text()), sheetName: file.name };
  }
  if (name.endsWith(".xls") || name.endsWith(".numbers") || name.endsWith(".ods")) {
    throw new FileProblem("This file type can't be read. In Excel, use File → Save As → Excel Workbook (.xlsx), or download as .xlsx from Google Sheets.");
  }
  if (!name.endsWith(".xlsx") && !name.endsWith(".xlsm")) {
    throw new FileProblem("Choose an Excel workbook (.xlsx) or a .csv file.");
  }

  const { default: readExcelFile } = await import("read-excel-file/universal-single-thread");
  let sheets: { sheet: string; data: unknown[][] }[];
  try {
    sheets = await readExcelFile(file);
  } catch {
    throw new FileProblem("This file couldn't be opened as an Excel workbook. Is it password-protected or damaged?");
  }
  const sheet =
    sheets.find((candidate) => candidate.sheet.trim().toLowerCase() === INVENTORY_SHEET_NAME.toLowerCase()) ?? sheets[0];
  if (!sheet) throw new FileProblem("The workbook has no sheets.");
  return { cells: sheet.data.map((row) => row.map(toCell)), sheetName: sheet.sheet };
}

const bold = (value: string) => ({ value, fontWeight: "bold" as const });
const text = (value: string | null | undefined) => (value ? { value } : null);

/**
 * Builds the inventory workbook: the Inventory sheet (current products, or
 * just headers for a blank template), a Categories sheet and a Help sheet.
 */
export async function downloadInventoryWorkbook(products: ProductRecord[] | null, fileName: string): Promise<void> {
  const { default: writeExcelFile } = await import("write-excel-file/universal-single-thread");
  const categoryName = new Map(catalogCategories.map((category) => [category.id, category.name]));

  // Listed products first in featured order, then hidden ones.
  const ordered = [...(products ?? [])].sort(
    (a, b) => Number(a.status === "hidden") - Number(b.status === "hidden") || a.sortOrder - b.sortOrder,
  );

  const inventory = [
    INVENTORY_COLUMNS.map((column) => bold(column.header)),
    ...ordered.map((product) =>
      INVENTORY_COLUMNS.map((column) => {
        switch (column.field) {
          case "sku": return { value: product.sku, type: String };
          case "name": return text(product.name);
          case "category": return { value: categoryName.get(product.categoryId) ?? product.categoryId };
          case "brand": return text(product.brand);
          case "price": return product.priceCents == null ? null : { value: product.priceCents / 100, format: "0.00" };
          case "stock": return product.stock == null ? null : { value: product.stock, format: "0" };
          case "status": return { value: product.status === "hidden" ? "Hidden" : product.outOfStock ? "Out of stock" : "Active" };
          case "image": return text(product.imageRef);
          case "description": return text(product.description);
          case "tags": return text(product.tags.join(", "));
          case "regulated": return text({ ends: "Vape", tobacco: "Tobacco", hemp: "Hemp", kratom: "Kratom", none: "None" }[product.regulated]);
          case "fdaAuthorized": return product.fdaAuthorized == null ? null : { value: product.fdaAuthorized ? "Yes" : "No" };
          case "madeIn": return text(product.madeIn);
        }
      }),
    ),
  ];

  const categories = [
    [bold("Category"), bold("ID"), bold("Also accepted")],
    ...catalogCategories.map((category) => [
      { value: category.name },
      { value: category.id },
      { value: category.aliases.join(", ") },
    ]),
  ];

  const help = [
    [bold("Column"), bold("Required"), bold("What to enter"), bold("Example")],
    ...INVENTORY_COLUMNS.map((column) => [
      { value: column.header },
      { value: column.required ? "Yes" : "" },
      { value: column.help, wrap: true },
      { value: column.example },
    ]),
    [],
    [{ value: "Keep the column names in row 1. Columns can be in any order, and extra columns are ignored.", columnSpan: 4 }],
    [{ value: "Leave a column out entirely to keep that field as it is; an empty cell in a column clears that field.", columnSpan: 4 }],
    [{ value: "Upload the file at /admin/inventory. You'll see every change before anything is saved.", columnSpan: 4 }],
  ];

  const blob = await writeExcelFile([
    {
      data: inventory,
      sheet: INVENTORY_SHEET_NAME,
      columns: INVENTORY_COLUMNS.map((column) => ({ width: column.width })),
      stickyRowsCount: 1,
    },
    { data: categories, sheet: "Categories", columns: [{ width: 24 }, { width: 18 }, { width: 60 }], stickyRowsCount: 1 },
    { data: help, sheet: "Help", columns: [{ width: 14 }, { width: 10 }, { width: 80 }, { width: 34 }], stickyRowsCount: 1 },
  ] as Parameters<typeof writeExcelFile>[0]).toBlob();

  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: url, download: fileName });
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Longest side of an uploaded photo, in pixels. */
const PHOTO_MAX_SIDE = 1600;

/**
 * Shrinks a photo to at most 1600px and re-encodes it as WebP (or JPEG where
 * the browser can't write WebP), keeping its file name so it still matches the
 * sheet. GIFs are uploaded as they are, to keep animation.
 */
export async function preparePhoto(file: File): Promise<File> {
  if (file.type === "image/gif") return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new FileProblem(`${file.name} couldn't be read. Save it as JPG or PNG and try again (iPhone HEIC photos need converting).`);
  }
  const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = Object.assign(document.createElement("canvas"), {
    width: Math.round(bitmap.width * scale),
    height: Math.round(bitmap.height * scale),
  });
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  const encode = (type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85));
  let blob = await encode("image/webp");
  if (!blob || blob.type !== "image/webp") blob = await encode("image/jpeg");
  if (!blob) throw new FileProblem(`${file.name} couldn't be converted.`);

  const base = file.name.replace(/\.[^.]+$/, "");
  return new File([blob], `${base}.${blob.type === "image/webp" ? "webp" : "jpg"}`, { type: blob.type });
}
