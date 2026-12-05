import { checkSameOrigin } from "../../../../../backend/auth/admin.ts";
import { getDb } from "../../../../../backend/db/index.ts";
import { checkoutConfig } from "../../../../../backend/orders/config.ts";
import { getOrderByToken } from "../../../../../backend/orders/store.ts";
import { startCardPayment } from "../../../../../backend/payments/service.ts";

type Context = { params: Promise<{ token: string }> };

/** A fresh hosted payment page for an unpaid card order (the previous one may have expired). */
export async function POST(request: Request, { params }: Context) {
  if (!checkSameOrigin(request)) return Response.json({ error: "Cross-site request refused." }, { status: 403 });
  try {
    const { token } = await params;
    const order = await getOrderByToken(getDb(), token);
    if (!order) return Response.json({ error: "Order not found." }, { status: 404 });
    if (order.status !== "pending_payment") return Response.json({ error: "This order doesn't need payment." }, { status: 409 });
    return Response.json({ payment: await startCardPayment(checkoutConfig(), order, new URL(request.url).origin) });
  } catch (error) {
    console.error("Couldn't start card payment", error);
    return Response.json({ error: "Card payment isn't working right now. Please try again shortly." }, { status: 502 });
  }
}
