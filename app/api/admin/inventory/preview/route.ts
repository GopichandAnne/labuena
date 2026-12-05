import { requireAdmin } from "../../../../../backend/auth/admin.ts";
import { errorResponse, readJson } from "../../../../../backend/http.ts";
import { previewSync, readSyncRequest } from "../../../../../backend/inventory/service.ts";

/** Shows what a sheet would change. Writes nothing. */
export async function POST(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    return Response.json(await previewSync(readSyncRequest(await readJson(request))));
  } catch (error) {
    return errorResponse(error);
  }
}
