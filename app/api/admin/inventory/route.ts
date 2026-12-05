import { requireAdmin } from "../../../../backend/auth/admin.ts";
import { getDb } from "../../../../backend/db/index.ts";
import { errorResponse } from "../../../../backend/http.ts";
import { listRecentSyncs, loadProductRecords } from "../../../../backend/inventory/store.ts";

/** Every product (for the Excel export) and the recent sync history. */
export async function GET(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    const db = getDb();
    const [products, syncs] = await Promise.all([loadProductRecords(db), listRecentSyncs(db)]);
    return Response.json({ products, syncs }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
