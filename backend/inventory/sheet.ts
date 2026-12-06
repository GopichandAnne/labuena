import { catalogCategories, findCategory } from "../../app/(shop)/catalog/catalog-data.ts";
import { INVENTORY_COLUMNS, columnForHeader, headerKey, type InventoryField } from "./columns.ts";
import { defaultRegulated, parseRegulated, type Regulated } from "../compliance/rules.ts";

/** A spreadsheet cell as sent from the browser. Dates arrive as ISO strings. */
export type Cell = string | number | boolean | null;

export type InventoryIssue = {
  level: "error" | "warning";
  message: string;
  /** Spreadsheet row number as shown in Excel, when the issue is about one row. */
  row?: number;
  sku?: string;
  column?: string;
};

/** One valid spreadsheet row, ready to compare with the database. */
export type InventoryRow = {
  row: number;
  sku: string;
  name: string;
  categoryId: string;
  brand: string | null;
  description: string | null;
  priceCents: number | null;
  stock: number | null;
  status: "active" | "hidden";
  /** Status said "Out of stock": listed, can't be ordered, customers can ask to be told when it's back. */
  outOfStock: boolean;
  imageRef: string | null;
  tags: string[];
  regulated: Regulated;
  fdaAuthorized: boolean | null;
  madeIn: string | null;
};

export type ParsedSheet = {
  rows: InventoryRow[];
  /** Rows skipped because their department is mapped to "don't list online", by department. */
  skipped: { department: string; count: number }[];
  /** Departments that match no category or mapping, with how many rows use each. */
  unmappedDepartments: { department: string; count: number }[];
  /** SKUs of rows that had errors (so a full sync doesn't hide those products). */
  errorSkus: string[];
  issues: InventoryIssue[];
  /** Headers that were recognized, by field. */
  columns: Partial<Record<InventoryField, string>>;
  /** Headers that were not recognized and were skipped. */
  ignoredColumns: string[];
};

export const MAX_ROWS = 10_000;
const MAX_SKU = 64;
const MAX_NAME = 150;
const MAX_DESCRIPTION = 300;
const MAX_TAGS = 20;
const MAX_PRICE_CENTS = 10_000_00;

const ACTIVE_WORDS = new Set(["", "active", "yes", "y", "true", "1", "show", "shown", "visible", "listed", "online", "published", "on"]);
const HIDDEN_WORDS = new Set(["hidden", "hide", "no", "n", "false", "0", "inactive", "draft", "offline", "archived", "disabled", "off", "unlisted"]);

function text(cell: Cell | undefined): string {
  if (cell == null) return "";
  if (typeof cell === "number") {
    // Whole numbers (common for numeric SKUs and barcodes) without ".0" or exponent.
    return Number.isInteger(cell) ? BigInt(cell).toString() : String(cell);
  }
  return String(cell).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
}

function isBlankRow(row: Cell[]): boolean {
  return row.every((cell) => text(cell) === "");
}

/** Finds the header row: the first of the top 10 rows with at least two recognized headers. */
function findHeaderRow(matrix: Cell[][]): number {
  const limit = Math.min(matrix.length, 10);
  for (let index = 0; index < limit; index++) {
    const recognized = (matrix[index] ?? []).filter((cell) => columnForHeader(text(cell))).length;
    if (recognized >= 2) return index;
  }
  return -1;
}

export function parsePrice(cell: Cell): { cents: number | null; error?: string } {
  if (typeof cell === "number") {
    if (!Number.isFinite(cell) || cell < 0) return { cents: null, error: "Price can't be negative." };
    const cents = Math.round(cell * 100);
    return cents > MAX_PRICE_CENTS ? { cents: null, error: "Price is over $10,000. Check for a typo." } : { cents };
  }
  const value = text(cell).toLowerCase();
  if (!value || ["call", "call for price", "n/a", "na", "-", "tbd"].includes(value)) return { cents: null };
  let cleaned = value.replace(/usd|\$|\s/g, "");
  // "1,299.50" uses commas for thousands; "9,50" (some regions' Excel) uses a decimal comma.
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) cleaned = cleaned.replace(/,/g, "");
  else if (/^\d+,\d{1,2}$/.test(cleaned)) cleaned = cleaned.replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(cleaned)) {
    return { cents: null, error: `Price "${text(cell)}" isn't a number. Use something like 24.99.` };
  }
  return parsePrice(Number(cleaned));
}

export function parseStock(cell: Cell): { stock: number | null; error?: string; warning?: string } {
  const raw = typeof cell === "number" ? cell : text(cell).replace(/,/g, "");
  if (raw === "") return { stock: null };
  const value = typeof raw === "number" ? raw : /^-?\d+(\.0+)?$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isFinite(value) || !Number.isInteger(value)) {
    return { stock: null, error: `Stock "${text(cell)}" must be a whole number, like 12.` };
  }
  if (value < 0) {
    return { stock: 0, warning: `Stock is ${value}; listed as sold out.` };
  }
  return { stock: value };
}

const OUT_OF_STOCK_WORDS = new Set(["out of stock", "out", "sold out", "oos", "out-of-stock", "soldout", "back soon", "coming soon"]);

export function parseStatus(cell: Cell): { status: "active" | "hidden"; outOfStock: boolean; error?: string } {
  const value = text(cell).toLowerCase().replace(/\s+/g, " ");
  if (ACTIVE_WORDS.has(value)) return { status: "active", outOfStock: false };
  if (OUT_OF_STOCK_WORDS.has(value)) return { status: "active", outOfStock: true };
  if (HIDDEN_WORDS.has(value)) return { status: "hidden", outOfStock: false };
  return { status: "active", outOfStock: false, error: `Status "${text(cell)}" should be Active, Out of stock or Hidden.` };
}

export function parseTags(cell: Cell): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const part of text(cell).split(/[,;|\n]/)) {
    const tag = part.trim();
    if (tag && !seen.has(tag.toLowerCase())) {
      seen.add(tag.toLowerCase());
      tags.push(tag);
    }
  }
  return tags.slice(0, MAX_TAGS);
}

/**
 * Reads an inventory sheet (an array of rows of cells, as produced by
 * read-excel-file or the CSV parser) into validated rows plus a list of
 * problems. A sheet with any "error" issue must not be applied.
 */
export type SheetOptions = {
  /**
   * POS department -> category ID, or null for "don't list online". Keys are
   * normalized with headerKey. Used when the Category column isn't a known category.
   */
  departments?: Map<string, string | null>;
};

export function parseInventorySheet(matrix: Cell[][], options: SheetOptions = {}): ParsedSheet {
  const issues: InventoryIssue[] = [];
  const result: ParsedSheet = { rows: [], skipped: [], unmappedDepartments: [], errorSkus: [], issues, columns: {}, ignoredColumns: [] };
  const skippedCounts = new Map<string, number>();
  const unmappedCounts = new Map<string, number>();

  const headerIndex = findHeaderRow(matrix);
  if (headerIndex < 0) {
    issues.push({
      level: "error",
      message: "Couldn't find the header row. The first row should have column names like SKU, Name, Category, Price and Stock.",
    });
    return result;
  }

  const fieldIndex = new Map<InventoryField, number>();
  (matrix[headerIndex] ?? []).forEach((cell, index) => {
    const header = text(cell);
    if (!header) return;
    const column = columnForHeader(header);
    if (!column) {
      result.ignoredColumns.push(header);
    } else if (fieldIndex.has(column.field)) {
      issues.push({
        level: "warning",
        column: header,
        message: `Both "${result.columns[column.field]}" and "${header}" look like the ${column.header} column. Using "${result.columns[column.field]}".`,
      });
    } else {
      fieldIndex.set(column.field, index);
      result.columns[column.field] = header;
    }
  });

  // A POS export may have only a "Description" column for the product name.
  if (!fieldIndex.has("name") && fieldIndex.has("description")) {
    fieldIndex.set("name", fieldIndex.get("description")!);
    fieldIndex.delete("description");
    result.columns.name = result.columns.description;
    delete result.columns.description;
  }

  const missing = INVENTORY_COLUMNS.filter((column) => column.required && !fieldIndex.has(column.field));
  if (missing.length) {
    issues.push({
      level: "error",
      message: `Missing required ${missing.length === 1 ? "column" : "columns"}: ${missing.map((column) => column.header).join(", ")}.`,
    });
    return result;
  }

  const dataRows = matrix.slice(headerIndex + 1);
  if (dataRows.length > MAX_ROWS) {
    issues.push({ level: "error", message: `The sheet has ${dataRows.length} rows. The limit is ${MAX_ROWS}; split it into smaller files.` });
    return result;
  }

  const seenSkus = new Map<string, number>();
  const categoryNames = catalogCategories.map((category) => category.name).join(", ");

  dataRows.forEach((cells, offset) => {
    if (!Array.isArray(cells) || isBlankRow(cells)) return;
    const row = headerIndex + offset + 2; // 1-based, and the header row is above.
    const cell = (field: InventoryField): Cell => {
      const index = fieldIndex.get(field);
      return index === undefined ? null : (cells[index] ?? null);
    };
    const rowIssues: InventoryIssue[] = [];
    const fail = (column: string, message: string) => rowIssues.push({ level: "error", row, column, message });
    const warn = (column: string, message: string) => rowIssues.push({ level: "warning", row, column, message });

    const sku = text(cell("sku")).replace(/\s+/g, " ");
    if (!sku) fail("SKU", "SKU is empty. Every product needs its own SKU.");
    else if (sku.length > MAX_SKU) fail("SKU", `SKU is longer than ${MAX_SKU} characters.`);
    else {
      const firstRow = seenSkus.get(sku.toLowerCase());
      if (firstRow) fail("SKU", `SKU "${sku}" is also used on row ${firstRow}. Each SKU must be unique.`);
      else seenSkus.set(sku.toLowerCase(), row);
    }

    const name = text(cell("name")).replace(/\s+/g, " ");
    if (!name) fail("Name", "Name is empty.");
    else if (name.length > MAX_NAME) fail("Name", `Name is longer than ${MAX_NAME} characters.`);

    const categoryText = text(cell("category"));
    let category = categoryText ? findCategory(categoryText) : undefined;
    if (categoryText && !category && options.departments?.has(headerKey(categoryText))) {
      const mapped = options.departments.get(headerKey(categoryText));
      if (mapped === null) {
        // This department isn't sold online: skip the row quietly.
        skippedCounts.set(categoryText, (skippedCounts.get(categoryText) ?? 0) + 1);
        return;
      }
      category = catalogCategories.find((candidate) => candidate.id === mapped);
    }
    if (!categoryText) fail("Category", `Category is empty. Use one of: ${categoryNames}.`);
    else if (!category) {
      unmappedCounts.set(categoryText, (unmappedCounts.get(categoryText) ?? 0) + 1);
      fail("Category", `Unknown category "${categoryText}". Use one of: ${categoryNames}, or map this department to a category.`);
    }

    const price = parsePrice(cell("price"));
    if (price.error) fail("Price", price.error);

    const stock = parseStock(cell("stock"));
    if (stock.error) fail("Stock", stock.error);
    if (stock.warning) warn("Stock", stock.warning);

    const status = parseStatus(cell("status"));
    if (status.error) fail("Status", status.error);

    const typeText = text(cell("regulated"));
    const regulated = typeText ? parseRegulated(typeText) : null;
    if (typeText && !regulated) fail("Type", `Type "${typeText}" should be Vape, Tobacco, Hemp, Kratom or None.`);
    const fdaText = text(cell("fdaAuthorized")).toLowerCase();
    const fdaAuthorized = !fdaText ? null : ["yes", "y", "true", "1", "authorized"].includes(fdaText) ? true : ["no", "n", "false", "0"].includes(fdaText) ? false : undefined;
    if (fdaAuthorized === undefined) fail("FDA authorized", `"${text(cell("fdaAuthorized"))}" should be Yes or No.`);
    const madeIn = text(cell("madeIn")).replace(/\s+/g, " ").slice(0, 60) || null;

    let description = text(cell("description")).replace(/\s+/g, " ") || null;
    if (description && description.length > MAX_DESCRIPTION) {
      warn("Description", `Description was cut to ${MAX_DESCRIPTION} characters.`);
      description = description.slice(0, MAX_DESCRIPTION);
    }

    for (const issue of rowIssues) issue.sku = sku || undefined;
    issues.push(...rowIssues);
    if (rowIssues.some((issue) => issue.level === "error") || !category) {
      if (sku) result.errorSkus.push(sku);
      return;
    }

    result.rows.push({
      row,
      sku,
      name,
      categoryId: category.id,
      brand: text(cell("brand")).replace(/\s+/g, " ") || null,
      description,
      priceCents: price.cents,
      stock: stock.stock,
      status: status.status,
      outOfStock: status.outOfStock,
      imageRef: text(cell("image")) || null,
      tags: parseTags(cell("tags")),
      regulated: regulated ?? defaultRegulated(category.id),
      fdaAuthorized: fdaAuthorized ?? null,
      madeIn,
    });
  });

  result.skipped = [...skippedCounts].map(([department, count]) => ({ department, count }));
  result.unmappedDepartments = [...unmappedCounts].map(([department, count]) => ({ department, count })).sort((a, b) => b.count - a.count);

  if (result.rows.length === 0 && !issues.some((issue) => issue.level === "error")) {
    issues.push({ level: "error", message: "The sheet has no products under the header row." });
  }

  return result;
}
