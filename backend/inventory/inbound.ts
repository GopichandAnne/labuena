import { env } from "cloudflare:workers";
import PostalMime from "postal-mime";
import { getDb } from "../db/index.ts";
import { getSettings } from "../settings/store.ts";
import { autoImport, type AutoImportResult } from "./auto-import.ts";
import { pickInventoryAttachment, readInventoryBytes, UnreadableFile } from "./files.ts";
import { loadImageLibrary } from "./service.ts";
import type { Cell } from "./sheet.ts";
import { recordHeldImport } from "./store.ts";

/** R2 folder for imports held for review (not served publicly; see backend/media). */
export const HELD_IMPORT_FOLDER = "imports/";

async function saveForReview(fileName: string, cells: Cell[][]): Promise<string | null> {
  const bucket = (env as { MEDIA?: R2Bucket }).MEDIA;
  if (!bucket) return null;
  const key = `${HELD_IMPORT_FOLDER}${new Date().toISOString().replace(/[:.]/g, "-")}-${crypto.randomUUID().slice(0, 8)}.json`;
  await bucket.put(key, JSON.stringify({ fileName, cells }), { httpMetadata: { contentType: "application/json" } });
  return key;
}

export async function loadHeldImport(fileKey: string): Promise<{ fileName: string; cells: Cell[][] } | null> {
  const bucket = (env as { MEDIA?: R2Bucket }).MEDIA;
  if (!bucket || !fileKey.startsWith(HELD_IMPORT_FOLDER)) return null;
  const object = await bucket.get(fileKey);
  return object ? ((await object.json()) as { fileName: string; cells: Cell[][] }) : null;
}

/** Runs an automatic import for a received file. */
export async function importReceivedFile(fileName: string, bytes: ArrayBuffer, source: "email" | "api"): Promise<AutoImportResult> {
  const db = getDb();
  const settings = await getSettings(db);
  let cells: Cell[][];
  try {
    cells = await readInventoryBytes(fileName, bytes);
  } catch (error) {
    if (!(error instanceof UnreadableFile)) throw error;
    const importId = await recordHeldImport(db, { fileName, source, mode: settings.imports.mode, note: error.message, fileKey: null, plan: null, rowCount: 0 });
    return { status: "held", reason: error.message, importId };
  }
  return autoImport(db, { fileName, cells, source }, settings.imports, { library: await loadImageLibrary(), saveForReview });
}

/** The sender address from a From header like `"Modisoft" <reports@modisoft.com>`. */
export function senderAddress(value: string | null | undefined): string {
  const match = value?.match(/<([^>]+)>/);
  return (match ? match[1] : value ?? "").trim().toLowerCase();
}

type InboundEmail = {
  from: string;
  headers: Headers;
  raw: ReadableStream;
  setReject(reason: string): void;
};

/**
 * Handles mail sent to the inventory address (Cloudflare Email Routing ->
 * this Worker). Only senders listed in Settings are accepted, and mail that
 * fails DMARC is refused. The first .xlsx or .csv attachment is imported.
 */
export async function handleInventoryEmail(message: InboundEmail): Promise<void> {
  const db = getDb();
  const { imports } = await getSettings(db);
  const envelopeFrom = message.from.toLowerCase();
  const headerFrom = senderAddress(message.headers.get("from"));
  const allowed = imports.allowedSenders.includes(envelopeFrom) || imports.allowedSenders.includes(headerFrom);
  if (!allowed) {
    console.warn(`Inventory email from ${headerFrom || envelopeFrom} refused: sender not allowed.`);
    message.setReject("This address only accepts inventory reports from approved senders.");
    return;
  }
  if (/dmarc=fail/i.test(message.headers.get("authentication-results") ?? "")) {
    console.warn(`Inventory email from ${headerFrom} refused: DMARC failed.`);
    message.setReject("Message failed sender authentication.");
    return;
  }

  const email = await PostalMime.parse(message.raw);
  const attachment = pickInventoryAttachment(email.attachments);
  if (!attachment) {
    await recordHeldImport(db, {
      fileName: email.subject || "(no subject)",
      source: "email",
      mode: imports.mode,
      note: `Email from ${headerFrom} had no .xlsx or .csv attachment.`,
      fileKey: null,
      plan: null,
      rowCount: 0,
    });
    return;
  }
  const content = attachment.content;
  const bytes = typeof content === "string" ? new TextEncoder().encode(content).buffer : content instanceof ArrayBuffer ? content : new Uint8Array(content).buffer;
  const result = await importReceivedFile(attachment.filename ?? "report.xlsx", bytes as ArrayBuffer, "email");
  console.log(`Inventory email from ${headerFrom}: ${result.status === "applied" ? `applied (${result.added} new, ${result.updated} updated, ${result.hidden} hidden)` : `held: ${result.reason}`}`);
}
