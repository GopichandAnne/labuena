import { getDb } from "../../../../backend/db/index.ts";
import { errorResponse } from "../../../../backend/http.ts";
import { checkoutConfig } from "../../../../backend/orders/config.ts";
import { handleWebhook } from "../../../../backend/payments/service.ts";

/**
 * Authorize.net webhook endpoint (Account → Webhooks). Subscribe to
 * net.authorize.payment.authcapture.created.
 */
export async function POST(request: Request) {
  try {
    const body = await request.text();
    if (body.length > 64 * 1024) return new Response(null, { status: 413 });
    const status = await handleWebhook(getDb(), checkoutConfig(), body, request.headers.get("x-anet-signature"));
    return new Response(null, { status });
  } catch (error) {
    // A 5xx makes Authorize.net retry later.
    return errorResponse(error);
  }
}
