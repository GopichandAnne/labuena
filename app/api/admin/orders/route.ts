import { requireAdmin } from "../../../../backend/auth/admin.ts";
import { getDb } from "../../../../backend/db/index.ts";
import { errorResponse } from "../../../../backend/http.ts";
import { listOrdersForAdmin } from "../../../../backend/orders/store.ts";

export async function GET(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    return Response.json({ orders: await listOrdersForAdmin(getDb()) }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
