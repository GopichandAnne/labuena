import { requireAdmin } from "../../../../backend/auth/admin.ts";
import { getDb } from "../../../../backend/db/index.ts";
import { errorResponse } from "../../../../backend/http.ts";
import { listOrdersForAdmin } from "../../../../backend/orders/store.ts";
import { listNotifications } from "../../../../backend/notifications/service.ts";

export async function GET(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    const db = getDb();
    const orders = await listOrdersForAdmin(db);
    const texts = await listNotifications(db, orders.map((order) => order.id));
    return Response.json(
      { orders: orders.map((order) => ({ ...order, texts: texts.filter((text) => text.orderId === order.id) })) },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
