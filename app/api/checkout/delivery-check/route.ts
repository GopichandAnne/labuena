import { checkSameOrigin } from "../../../../backend/auth/admin.ts";
import { getDb } from "../../../../backend/db/index.ts";
import { checkDeliveryAddress } from "../../../../backend/delivery/check.ts";
import { readDeliveryAddress } from "../../../../backend/delivery/geo.ts";
import { errorResponse, readJson } from "../../../../backend/http.ts";
import { allowOrderAttempt } from "../../../../backend/orders/public.ts";
import { getSettings } from "../../../../backend/settings/store.ts";

/** Checks a delivery address against the delivery radius while the customer fills in checkout. */
export async function POST(request: Request) {
  if (!checkSameOrigin(request)) return Response.json({ error: "Cross-site request refused." }, { status: 403 });
  if (!(await allowOrderAttempt(request, "address"))) return Response.json({ error: "Too many tries. Wait a minute." }, { status: 429 });
  try {
    const body = (await readJson(request)) as { address?: unknown };
    const { address, errors } = readDeliveryAddress(body.address);
    if (!address) return Response.json({ ok: false, fieldErrors: errors, message: "Check the address." }, { status: 400 });
    const { delivery } = await getSettings(getDb());
    return Response.json(await checkDeliveryAddress(delivery, address));
  } catch (error) {
    return errorResponse(error);
  }
}
