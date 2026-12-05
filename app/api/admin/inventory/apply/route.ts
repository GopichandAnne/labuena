import { requireAdmin } from "../../../../../backend/auth/admin.ts";
import { errorResponse, readJson } from "../../../../../backend/http.ts";
import { applySync, readSyncRequest } from "../../../../../backend/inventory/service.ts";

/** Applies a sheet in one transaction. */
export async function POST(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    return Response.json(await applySync(readSyncRequest(await readJson(request))));
  } catch (error) {
    return errorResponse(error);
  }
}
