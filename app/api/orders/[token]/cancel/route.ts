import { checkSameOrigin } from "../../../../../backend/auth/admin.ts";
import { getDb } from "../../../../../backend/db/index.ts";
import { errorResponse } from "../../../../../backend/http.ts";
import { cancelUnpaidOrder } from "../../../../../backend/orders/store.ts";

type Context = { params: Promise<{ token: string }> };

/** Lets a customer cancel their own order while it's still waiting for card payment. */
export async function POST(request: Request, { params }: Context) {
  if (!checkSameOrigin(request)) return Response.json({ error: "Cross-site request refused." }, { status: 403 });
  try {
    const { token } = await params;
    if (!(await cancelUnpaidOrder(getDb(), token))) {
      return Response.json({ error: "This order can't be cancelled online. Call the shop for help." }, { status: 409 });
    }
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
