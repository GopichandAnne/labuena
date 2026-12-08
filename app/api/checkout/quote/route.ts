import { catalogCategories } from "../../../(shop)/catalog/catalog-data.ts";
import { payOptions } from "../../../../backend/payments/in-person.ts";
import { getDb } from "../../../../backend/db/index.ts";
import { errorResponse, readJson } from "../../../../backend/http.ts";
import { smsAvailable } from "../../../../backend/notifications/service.ts";
import { CartError, readCartItems } from "../../../../backend/orders/cart.ts";
import { checkoutConfig, paymentMethods } from "../../../../backend/orders/config.ts";
import { quoteCart } from "../../../../backend/orders/pricing.ts";
import { getSettings } from "../../../../backend/settings/store.ts";

/** Prices the visitor's cart with current prices, stock, deals and delivery. Writes nothing. */
export async function POST(request: Request) {
  try {
    const body = (await readJson(request)) as { items?: unknown; code?: unknown; fulfillment?: unknown };
    const items = readCartItems(body?.items);
    const db = getDb();
    const config = checkoutConfig();
    const { delivery, compliance, payments } = await getSettings(db);
    const fulfillment = body.fulfillment === "delivery" && delivery.enabled ? "delivery" : "pickup";
    const cart = await quoteCart(db, items, {
      taxBps: config.taxBps,
      code: typeof body.code === "string" ? body.code : null,
      fulfillment,
      delivery,
      compliance,
    });
    const categoryName = new Map(catalogCategories.map((category) => [category.id, category.name]));
    return Response.json({
      cart,
      paymentMethods: paymentMethods(config),
      // Ways to pay at pickup or at the door.
      payOptions: payOptions(payments),
      smsAvailable: smsAvailable(),
      // Texas HSC §161.454(b) notice, shown when the cart has e-cigarette products.
      hasVapes: cart.lines.some((line) => line.regulated === "ends"),
      delivery: {
        enabled: delivery.enabled,
        radiusMiles: delivery.radiusMiles,
        feeCents: delivery.feeCents,
        freeOverCents: delivery.freeOverCents,
        minimumCents: delivery.minimumCents,
        note: delivery.note,
        categories: delivery.categories.map((id) => categoryName.get(id) ?? id),
      },
    });
  } catch (error) {
    if (error instanceof CartError) return Response.json({ error: error.message }, { status: 400 });
    return errorResponse(error);
  }
}
