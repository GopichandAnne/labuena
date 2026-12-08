import { checkSameOrigin } from "../../../backend/auth/admin.ts";
import { readPayIn } from "../../../backend/payments/in-person.ts";
import { getDb } from "../../../backend/db/index.ts";
import { checkDeliveryAddress } from "../../../backend/delivery/check.ts";
import { readDeliveryAddress } from "../../../backend/delivery/geo.ts";
import { errorResponse, readJson } from "../../../backend/http.ts";
import { notifyOrderInBackground } from "../../../backend/notifications/service.ts";
import { CartError, readCartItems } from "../../../backend/orders/cart.ts";
import { checkoutConfig, paymentMethods } from "../../../backend/orders/config.ts";
import { readCustomer } from "../../../backend/orders/customer.ts";
import { quoteCart } from "../../../backend/orders/pricing.ts";
import { allowOrderAttempt } from "../../../backend/orders/public.ts";
import { OutOfStockError, applyStaffAction, createOrder, getOrderByToken } from "../../../backend/orders/store.ts";
import { startCardPayment } from "../../../backend/payments/service.ts";
import { getSettings } from "../../../backend/settings/store.ts";

/**
 * Places an order. Everything is re-checked on the server: prices, stock and
 * deals are re-priced from the database, and a delivery address is looked up
 * again. If anything changed since the visitor saw it, nothing is created and
 * the new quote comes back so they can review it.
 */
export async function POST(request: Request) {
  if (!checkSameOrigin(request)) return Response.json({ error: "Cross-site request refused." }, { status: 403 });
  if (!(await allowOrderAttempt(request))) {
    return Response.json({ error: "Too many orders from this connection. Wait a minute, or call the shop." }, { status: 429 });
  }
  try {
    const body = (await readJson(request)) as Record<string, unknown>;
    const db = getDb();
    const config = checkoutConfig();
    const methods = paymentMethods(config);
    const paymentMethod = body.paymentMethod;
    if (paymentMethod !== "card" && paymentMethod !== "pickup") throw new CartError("Choose how you'd like to pay.");
    if (!methods.includes(paymentMethod)) throw new CartError("That payment option isn't available right now.");

    const { customer, errors } = readCustomer(body.customer);
    if (!customer) return Response.json({ error: "Check the highlighted details.", fieldErrors: errors }, { status: 400 });

    const settings = await getSettings(db);
    const payIn = paymentMethod === "pickup" ? readPayIn(body.payIn, settings.payments) : null;
    if (paymentMethod === "pickup" && !payIn) throw new CartError("Choose how you'll pay at pickup or delivery.");
    const fulfillment = body.fulfillment === "delivery" ? "delivery" : "pickup";
    let delivery: { address: NonNullable<ReturnType<typeof readDeliveryAddress>["address"]>; distanceMiles: number } | null = null;
    if (fulfillment === "delivery") {
      const { address, errors: addressErrors } = readDeliveryAddress(body.address);
      if (!address) return Response.json({ error: "Check the delivery address.", addressErrors }, { status: 400 });
      const check = await checkDeliveryAddress(settings.delivery, address);
      if (!check.ok) return Response.json({ error: check.message, addressErrors: { line1: check.message } }, { status: 400 });
      delivery = { address, distanceMiles: check.distanceMiles };
    }

    const items = readCartItems(body.items);
    const cart = await quoteCart(db, items, {
      taxBps: config.taxBps,
      code: typeof body.code === "string" ? body.code : null,
      fulfillment,
      delivery: settings.delivery,
      compliance: settings.compliance,
    });
    if (cart.problems.length || cart.blockers.length || cart.lines.length === 0) {
      return Response.json({ error: cart.blockers[0] ?? "Some items in your cart changed. Review your cart and try again.", cart }, { status: 409 });
    }
    // The total the visitor saw must still be right (prices or deals may have changed).
    if (Number.isInteger(body.expectedTotalCents) && body.expectedTotalCents !== cart.totalCents) {
      return Response.json({ error: "Your total changed since you opened checkout. Review the new total.", cart }, { status: 409 });
    }

    const expiresAt = paymentMethod === "card" ? new Date(Date.now() + config.holdMinutes * 60_000) : null;
    const created = await createOrder(db, { cart, customer, paymentMethod, payIn: payIn && { id: payIn.id, payTo: payIn.payTo }, delivery, expiresAt });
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
        { error: `Card payment isn't working right now, so the order wasn't placed.${methods.includes("pickup") ? " You can choose to pay in person instead." : " Please try again shortly."}` },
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
