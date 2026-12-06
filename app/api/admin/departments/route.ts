import { requireAdmin } from "../../../../backend/auth/admin.ts";
import { getDb } from "../../../../backend/db/index.ts";
import { errorResponse, readJson } from "../../../../backend/http.ts";
import { MappingError, deleteDepartmentMapping, listDepartmentMappings, saveDepartmentMappings } from "../../../../backend/inventory/departments.ts";

export async function GET(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    return Response.json({ mappings: await listDepartmentMappings(getDb()) }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}

/** { mappings: [{ department, categoryId | null }] } saves; { remove: department } deletes one. */
export async function POST(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    const body = (await readJson(request)) as { mappings?: unknown; remove?: unknown };
    const db = getDb();
    if (typeof body.remove === "string") await deleteDepartmentMapping(db, body.remove);
    else await saveDepartmentMappings(db, body.mappings);
    return Response.json({ mappings: await listDepartmentMappings(db) });
  } catch (error) {
    if (error instanceof MappingError) return Response.json({ error: error.message }, { status: 400 });
    return errorResponse(error);
  }
}
