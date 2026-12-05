import { getDb } from "../../../../backend/db/index.ts";
import { errorResponse, readJson } from "../../../../backend/http.ts";
import { CartError, priceCart, readCartItems } from "../../../../backend/orders/cart.ts";
import { checkoutConfig, paymentMethods } from "../../../../backend/orders/config.ts";
import { loadOrderableProducts } from "../../../../backend/orders/store.ts";
import { smsAvailable } from "../../../../backend/notifications/service.ts";

/** Prices the visitor's cart with current prices and stock. Writes nothing. */
export async function POST(request: Request) {
  try {
    const body = (await readJson(request)) as { items?: unknown };
    const items = readCartItems(body?.items);
    const config = checkoutConfig();
    const cart = priceCart(items, await loadOrderableProducts(getDb(), items.map((item) => item.sku)), config.taxBps);
    return Response.json({ cart, paymentMethods: paymentMethods(config), smsAvailable: smsAvailable() });
  } catch (error) {
    if (error instanceof CartError) return Response.json({ error: error.message }, { status: 400 });
    return errorResponse(error);
  }
}
