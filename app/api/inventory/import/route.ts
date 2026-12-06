import { env } from "cloudflare:workers";
import { errorResponse } from "../../../../backend/http.ts";
import { importReceivedFile } from "../../../../backend/inventory/inbound.ts";

const MAX_BYTES = 10 * 1024 * 1024;

async function tokenMatches(given: string, expected: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([given, expected].map((value) => crypto.subtle.digest("SHA-256", encoder.encode(value))));
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let difference = 0;
  for (let index = 0; index < x.length; index++) difference |= x[index] ^ y[index];
  return difference === 0;
}

/**
 * Automatic inventory import for scripts and automation tools:
 *
 *   curl -H "Authorization: Bearer $INVENTORY_IMPORT_TOKEN" -F file=@items.xlsx https://<site>/api/inventory/import
 *
 * Applies the file unless it looks wrong, in which case it's held for review
 * in /admin/inventory. Needs the INVENTORY_IMPORT_TOKEN secret (24+ characters).
 */
export async function POST(request: Request) {
  const expected = ((env as { INVENTORY_IMPORT_TOKEN?: string }).INVENTORY_IMPORT_TOKEN ?? "").trim();
  if (expected.length < 24) return Response.json({ error: "Automatic imports aren't set up." }, { status: 404 });
  const given = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!(await tokenMatches(given, expected))) return Response.json({ error: "Invalid token." }, { status: 401 });
  try {
    if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES) return Response.json({ error: "File is larger than 10 MB." }, { status: 413 });
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) return Response.json({ error: "Send the report as multipart form data in the \"file\" field." }, { status: 400 });
    if (file.size > MAX_BYTES) return Response.json({ error: "File is larger than 10 MB." }, { status: 413 });
    const result = await importReceivedFile(file.name, await file.arrayBuffer(), "api");
    return Response.json(result, { status: result.status === "applied" ? 200 : 202 });
  } catch (error) {
    return errorResponse(error);
  }
}
