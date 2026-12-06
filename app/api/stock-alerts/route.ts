import { checkSameOrigin } from "../../../backend/auth/admin.ts";
import { getDb } from "../../../backend/db/index.ts";
import { readJson } from "../../../backend/http.ts";
import { allowOrderAttempt } from "../../../backend/orders/public.ts";
import { StockAlertError, createStockAlert, readStockAlertRequest } from "../../../backend/stock-alerts/service.ts";

/** "Notify me when it's back" for an out-of-stock product. */
export async function POST(request: Request) {
  if (!checkSameOrigin(request)) return Response.json({ error: "Cross-site request refused." }, { status: 403 });
  if (!(await allowOrderAttempt(request, "address"))) return Response.json({ error: "Too many requests. Wait a minute and try again." }, { status: 429 });
  try {
    const alert = readStockAlertRequest(await readJson(request));
    return Response.json(await createStockAlert(getDb(), alert), { status: 201 });
  } catch (error) {
    if (error instanceof StockAlertError) return Response.json({ error: error.message }, { status: 400 });
    console.error("Stock alert failed", error);
    return Response.json({ error: "Something went wrong. Please call the shop." }, { status: 500 });
  }
}
