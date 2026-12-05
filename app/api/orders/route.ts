import { checkSameOrigin } from "../../../backend/auth/admin.ts";
import { getDb } from "../../../backend/db/index.ts";
import { errorResponse, readJson } from "../../../backend/http.ts";
import { CartError, priceCart, readCartItems } from "../../../backend/orders/cart.ts";
import { checkoutConfig, paymentMethods } from "../../../backend/orders/config.ts";
import { readCustomer } from "../../../backend/orders/customer.ts";
import { allowOrderAttempt } from "../../../backend/orders/public.ts";
import { OutOfStockError, applyStaffAction, createOrder, getOrderByToken, loadOrderableProducts } from "../../../backend/orders/store.ts";
import { notifyOrderInBackground } from "../../../backend/notifications/service.ts";
import { startCardPayment } from "../../../backend/payments/service.ts";

/**
 * Places an order. The cart is re-priced from the database; if anything
 * changed since the visitor saw it, nothing is created and the new prices
 * come back so they can review them. Card orders also get a hosted payment
 * page token.
 */
export async function POST(request: Request) {
  if (!checkSameOrigin(request)) return Response.json({ error: "Cross-site request refused." }, { status: 403 });
  if (!(await allowOrderAttempt(request))) {
    return Response.json({ error: "Too many orders from this connection. Wait a minute, or call the shop." }, { status: 429 });
  }
  try {
    const body = (await readJson(request)) as Record<string, unknown>;
    const config = checkoutConfig();
    const methods = paymentMethods(config);
    const paymentMethod = body.paymentMethod;
    if (paymentMethod !== "card" && paymentMethod !== "pickup") throw new CartError("Choose how you'd like to pay.");
    if (!methods.includes(paymentMethod)) throw new CartError("That payment option isn't available right now.");

    const { customer, errors } = readCustomer(body.customer);
    if (!customer) return Response.json({ error: "Check the highlighted details.", fieldErrors: errors }, { status: 400 });

    const items = readCartItems(body.items);
    const db = getDb();
    const cart = priceCart(items, await loadOrderableProducts(db, items.map((item) => item.sku)), config.taxBps);
    if (cart.problems.length || cart.lines.length === 0) {
      return Response.json({ error: "Some items in your cart changed. Review your cart and try again.", cart }, { status: 409 });
    }
    // The total the visitor saw must still be right.
    if (Number.isInteger(body.expectedTotalCents) && body.expectedTotalCents !== cart.totalCents) {
      return Response.json({ error: "Prices changed since you opened checkout. Review the new total.", cart }, { status: 409 });
    }

    const expiresAt = paymentMethod === "card" ? new Date(Date.now() + config.holdMinutes * 60_000) : null;
    const created = await createOrder(db, { cart, customer, paymentMethod, expiresAt });
    const orderUrl = `/orders/${created.token}`;
    if (paymentMethod === "pickup") {
      await notifyOrderInBackground(db, created.id, "placed");
      return Response.json({ orderUrl }, { status: 201 });
    }

    const order = (await getOrderByToken(db, created.token))!;
    try {
      const payment = await startCardPayment(config, order, new URL(request.url).origin);
      return Response.json({ orderUrl, payment }, { status: 201 });
    } catch (error) {
      console.error("Couldn't start card payment", error);
      await applyStaffAction(db, order.id, "cancel", { reason: "Card payment couldn't be started" });
      return Response.json(
        { error: `Card payment isn't working right now, so the order wasn't placed.${methods.includes("pickup") ? " You can choose pay at pickup instead." : " Please try again shortly."}` },
        { status: 502 },
      );
    }
  } catch (error) {
    if (error instanceof CartError) return Response.json({ error: error.message }, { status: 400 });
    if (error instanceof OutOfStockError) {
      return Response.json({ error: "Someone just bought the last of an item in your cart. Review your cart and try again." }, { status: 409 });
    }
    return errorResponse(error);
  }
}
