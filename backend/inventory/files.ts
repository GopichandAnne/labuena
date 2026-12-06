import { parseCsv } from "./csv.ts";
import { INVENTORY_SHEET_NAME } from "./columns.ts";
import type { Cell } from "./sheet.ts";

export class UnreadableFile extends Error {}

function toCell(value: unknown): Cell {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  return String(value);
}

/**
 * Reads an inventory file on the server (emailed or posted reports): CSV, or
 * the "Inventory" sheet (else the first sheet) of an .xlsx workbook.
 */
export async function readInventoryBytes(fileName: string, bytes: ArrayBuffer): Promise<Cell[][]> {
  const name = fileName.toLowerCase();
  if (name.endsWith(".csv") || name.endsWith(".txt") || name.endsWith(".tsv")) {
    return parseCsv(new TextDecoder().decode(bytes));
  }
  if (name.endsWith(".xlsx") || name.endsWith(".xlsm")) {
    const { default: readExcelFile } = await import("read-excel-file/universal-single-thread");
    let sheets: { sheet: string; data: unknown[][] }[];
    try {
      sheets = await readExcelFile(bytes);
    } catch {
      throw new UnreadableFile(`${fileName} couldn't be opened as an Excel workbook.`);
    }
    const sheet = sheets.find((candidate) => candidate.sheet.trim().toLowerCase() === INVENTORY_SHEET_NAME.toLowerCase()) ?? sheets[0];
    if (!sheet) throw new UnreadableFile(`${fileName} has no sheets.`);
    return sheet.data.map((row) => row.map(toCell));
  }
  throw new UnreadableFile(`${fileName} isn't an .xlsx or .csv file.`);
}

/** Picks the inventory report among email attachments: the first .xlsx or .csv. */
export function pickInventoryAttachment<T extends { filename?: string | null }>(attachments: T[]): T | undefined {
  return attachments.find((attachment) => /\.(xlsx|xlsm|csv)$/i.test(attachment.filename ?? ""));
}
