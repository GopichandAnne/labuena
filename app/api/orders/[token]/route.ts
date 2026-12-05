import { getDb } from "../../../../backend/db/index.ts";
import { errorResponse } from "../../../../backend/http.ts";
import { checkoutConfig } from "../../../../backend/orders/config.ts";
import { publicOrder } from "../../../../backend/orders/public.ts";
import { getOrderByToken } from "../../../../backend/orders/store.ts";
import { confirmPayment } from "../../../../backend/payments/service.ts";

type Context = { params: Promise<{ token: string }> };

/** The customer's order. An unpaid card order is checked with Authorize.net first. */
export async function GET(_request: Request, { params }: Context) {
  try {
    const { token } = await params;
    const db = getDb();
    let order = await getOrderByToken(db, token);
    if (!order) return Response.json({ error: "Order not found." }, { status: 404 });
    if (order.status === "pending_payment") {
      const paid = await confirmPayment(db, checkoutConfig(), order).catch((error) => {
        console.error("Payment check failed", error);
        return false;
      });
      if (paid) order = (await getOrderByToken(db, token))!;
    }
    return Response.json({ order: publicOrder(order) }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
