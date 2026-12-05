import { requireAdmin } from "../../../../../backend/auth/admin.ts";
import { getDb } from "../../../../../backend/db/index.ts";
import { errorResponse } from "../../../../../backend/http.ts";
import { loadImageLibrary } from "../../../../../backend/inventory/service.ts";
import { relinkPhotos } from "../../../../../backend/inventory/store.ts";

/** Called after photos are uploaded or deleted. */
export async function POST(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    return Response.json({ relinked: await relinkPhotos(getDb(), await loadImageLibrary()) });
  } catch (error) {
    return errorResponse(error);
  }
}
