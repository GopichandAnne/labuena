import { and, desc, eq, inArray, lte, sql } from "drizzle-orm";
import type { PayInPerson } from "../payments/in-person.ts";
import type { BatchItem } from "drizzle-orm/batch";
import type { Database } from "../db/index.ts";
import { OPEN_ORDER_STATUSES, orderDiscounts, orderItems, orders, products, type DeliveryAddress, type Handover, type OrderItemRow, type OrderRow, type OrderStatus } from "../db/schema.ts";
import type { OrderableProduct, PricedCart } from "./cart.ts";
import { newOrderNumber, newOrderToken, sqlTimestamp } from "./codes.ts";
import type { Customer } from "./customer.ts";

/** Units of a product held by open orders. */
export const reservedUnits = sql<number>`(
  SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi JOIN orders o ON o.id = oi.order_id
  WHERE oi.sku = ${products.sku} AND o.status IN ('pending_payment', 'placed', 'ready')
)`;

/** Stock minus reserved units; 0 when flagged out of stock; NULL when stock isn't tracked. */
export const availableUnits = sql<number | null>`CASE WHEN ${products.outOfStock} THEN 0 WHEN ${products.stock} IS NULL THEN NULL ELSE ${products.stock} - ${reservedUnits} END`;

export async function loadOrderableProducts(db: Database, skus: string[]): Promise<OrderableProduct[]> {
  if (skus.length === 0) return [];
  return db
    .select({
      sku: products.sku,
      categoryId: products.categoryId,
      regulated: products.regulated,
      name: products.name,
      brand: products.brand,
      image: products.image,
      priceCents: products.priceCents,
      status: products.status,
      available: availableUnits,
    })
    .from(products)
    .where(inArray(products.sku, skus));
}

export class OutOfStockError extends Error {}

export type NewOrder = {
  cart: PricedCart;
  customer: Customer;
  /** "card": paid online; "pickup": paid in person (at pickup, or on delivery). */
  paymentMethod: "card" | "pickup";
  /** In-person payments: the customer's chosen way to pay and, for payment apps, the shop account shown to them. */
  payIn?: { id: PayInPerson; payTo: string | null } | null;
  delivery?: { address: DeliveryAddress; distanceMiles: number } | null;
  /** For card orders: when the reservation is released if payment doesn't arrive. */
  expiresAt: Date | null;
};

export type OrderDiscountRow = typeof orderDiscounts.$inferSelect;
export type OrderWithItems = OrderRow & { items: OrderItemRow[]; discounts: OrderDiscountRow[] };

/**
 * Creates an order and reserves its items in one D1 batch (a transaction). The
 * stock guard trigger aborts the whole batch if any line would oversell.
 */
export async function createOrder(db: Database, order: NewOrder): Promise<OrderRow> {
  const { cart, customer } = order;
  for (let attempt = 0; attempt < 3; attempt++) {
    const number = newOrderNumber();
    const statements: BatchItem<"sqlite">[] = [
      db.insert(orders).values({
        number,
        token: newOrderToken(),
        status: order.paymentMethod === "card" ? "pending_payment" : "placed",
        paymentMethod: order.paymentMethod,
        payIn: order.paymentMethod === "pickup" ? (order.payIn?.id ?? null) : null,
        payTo: order.paymentMethod === "pickup" ? (order.payIn?.payTo ?? null) : null,
        customerName: customer.name,
        customerPhone: customer.phone,
        customerEmail: customer.email,
        notes: customer.notes,
        customerBirthDate: customer.birthDate,
        smsOptIn: customer.smsOptIn,
        fulfillment: cart.fulfillment,
        deliveryAddress: order.delivery?.address ?? null,
        deliveryDistance: order.delivery ? Math.round(order.delivery.distanceMiles * 100) : null,
        deliveryFeeCents: cart.deliveryFeeCents,
        discountCents: cart.discountCents,
        promoCode: cart.appliedCode,
        subtotalCents: cart.subtotalCents,
        taxCents: cart.taxCents,
        totalCents: cart.totalCents,
        expiresAt: order.expiresAt ? sqlTimestamp(order.expiresAt) : null,
      }),
      // INSERT ... SELECT, so each line finds the new order's id inside the same batch.
      ...cart.lines.map((line) =>
        db.insert(orderItems).select(
          db
            .select({
              id: sql<number>`NULL`.as("id"), // assigned by SQLite
              orderId: orders.id,
              sku: sql<string>`${line.sku}`.as("sku"),
              name: sql<string>`${line.name}`.as("name"),
              unitPriceCents: sql<number>`${line.unitPriceCents}`.as("unit_price_cents"),
              quantity: sql<number>`${line.quantity}`.as("quantity"),
              brand: sql<string | null>`${line.brand}`.as("brand"),
              regulated: sql<string>`${line.regulated}`.as("regulated"),
            })
            .from(orders)
            .where(eq(orders.number, number)),
        ),
      ),
      ...cart.discounts.map((discount) =>
        db.insert(orderDiscounts).select(
          db
            .select({
              id: sql<number>`NULL`.as("id"),
              orderId: orders.id,
              promotionId: sql<number>`${discount.promotionId}`.as("promotion_id"),
              name: sql<string>`${discount.name}`.as("name"),
              amountCents: sql<number>`${discount.amountCents}`.as("amount_cents"),
            })
            .from(orders)
            .where(eq(orders.number, number)),
        ),
      ),
    ];
    try {
      await db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
    } catch (error) {
      const message = errorText(error);
      if (message.includes("insufficient_stock")) throw new OutOfStockError("Some items just sold out.");
      if (message.includes("orders.number")) continue; // Order number collision; try another.
      throw error;
    }
    const [created] = await db.select().from(orders).where(eq(orders.number, number));
    return created;
  }
  throw new Error("Couldn't create a unique order number.");
}

function errorText(error: unknown): string {
  const parts: string[] = [];
  for (let current = error; current instanceof Error; current = current.cause) parts.push(current.message);
  return parts.join(" ");
}

async function withItems(db: Database, rows: OrderRow[]): Promise<OrderWithItems[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const [items, discounts] = await Promise.all([
    db.select().from(orderItems).where(inArray(orderItems.orderId, ids)).orderBy(orderItems.id),
    db.select().from(orderDiscounts).where(inArray(orderDiscounts.orderId, ids)).orderBy(orderDiscounts.id),
  ]);
  return rows.map((row) => ({
    ...row,
    items: items.filter((item) => item.orderId === row.id),
    discounts: discounts.filter((discount) => discount.orderId === row.id),
  }));
}

export async function getOrderByToken(db: Database, token: string): Promise<OrderWithItems | null> {
  const [row] = await db.select().from(orders).where(eq(orders.token, token));
  return row ? (await withItems(db, [row]))[0] : null;
}

export async function getOrderById(db: Database, id: number): Promise<OrderWithItems | null> {
  const [row] = await db.select().from(orders).where(eq(orders.id, id));
  return row ? (await withItems(db, [row]))[0] : null;
}

export async function getOrderByNumber(db: Database, number: string): Promise<OrderWithItems | null> {
  const [row] = await db.select().from(orders).where(eq(orders.number, number));
  return row ? (await withItems(db, [row]))[0] : null;
}

/** Open orders first (oldest first, so the queue reads top to bottom), then the 50 most recent closed ones. */
export async function listOrdersForAdmin(db: Database): Promise<OrderWithItems[]> {
  const open = await db.select().from(orders).where(inArray(orders.status, [...OPEN_ORDER_STATUSES])).orderBy(orders.id);
  const closed = await db
    .select()
    .from(orders)
    .where(inArray(orders.status, ["picked_up", "cancelled"]))
    .orderBy(desc(orders.id))
    .limit(50);
  return withItems(db, [...open, ...closed]);
}

const now = () => sql`CURRENT_TIMESTAMP`;

/**
 * Records a successful card payment. Normally moves the order from
 * pending_payment to placed. If the order was already cancelled (the payment
 * came in after the hold expired), it stays cancelled and is flagged for a
 * refund. Returns false if nothing changed (e.g. already recorded).
 */
export async function recordPayment(db: Database, orderId: number, transactionId: string): Promise<boolean> {
  const placed = await db
    .update(orders)
    .set({ status: "placed", paymentStatus: "paid", transactionId, paidAt: now(), expiresAt: null, updatedAt: now() })
    .where(and(eq(orders.id, orderId), eq(orders.status, "pending_payment")))
    .returning({ id: orders.id });
  if (placed.length) return true;
  const late = await db
    .update(orders)
    .set({ paymentStatus: "refund_due", transactionId, paidAt: now(), updatedAt: now() })
    .where(and(eq(orders.id, orderId), eq(orders.status, "cancelled"), eq(orders.paymentStatus, "unpaid")))
    .returning({ id: orders.id });
  return late.length > 0;
}

export type StaffAction = "ready" | "picked_up" | "cancel" | "refunded";

export class TransitionError extends Error {}

/**
 * Staff actions on an order. Each only applies from the right status, so a
 * double click or two staff members acting at once can't apply it twice.
 */
export async function applyStaffAction(
  db: Database,
  orderId: number,
  action: StaffAction,
  options: { handover?: Handover; reason?: string } = {},
): Promise<OrderRow> {
  let updated: { id: number }[] = [];

  if (action === "ready") {
    updated = await db
      .update(orders)
      .set({ status: "ready", readyAt: now(), updatedAt: now() })
      .where(and(eq(orders.id, orderId), eq(orders.status, "placed")))
      .returning({ id: orders.id });
  } else if (action === "picked_up") {
    if (!options.handover) throw new TransitionError("Check the customer's photo ID (21+) and record it before handing over the order.");
    // The items leave the shop: take them off stock. The EXISTS clause makes
    // this a no-op unless the order is still open, so it can't apply twice.
    const stillOpen = sql`EXISTS (SELECT 1 FROM orders WHERE id = ${orderId} AND status IN ('placed', 'ready'))`;
    const [, result] = await db.batch([
      db
        .update(products)
        .set({
          stock: sql`MAX(${products.stock} - (SELECT SUM(quantity) FROM order_items WHERE order_id = ${orderId} AND sku = ${products.sku}), 0)`,
          updatedAt: now(),
        })
        .where(
          and(
            sql`${products.stock} IS NOT NULL`,
            sql`${products.sku} IN (SELECT sku FROM order_items WHERE order_id = ${orderId})`,
            stillOpen,
          ),
        ),
      db
        .update(orders)
        .set({
          status: "picked_up",
          handover: options.handover,
          // Pay-at-pickup orders are paid at the counter.
          paymentStatus: sql`CASE WHEN ${orders.paymentStatus} = 'unpaid' THEN 'paid' ELSE ${orders.paymentStatus} END`,
          pickedUpAt: now(),
          updatedAt: now(),
        })
        .where(and(eq(orders.id, orderId), inArray(orders.status, ["placed", "ready"])))
        .returning({ id: orders.id }),
    ]);
    updated = result;
  } else if (action === "cancel") {
    updated = await db
      .update(orders)
      .set({
        status: "cancelled",
        cancelReason: options.reason?.slice(0, 200) || "Cancelled by the shop",
        paymentStatus: sql`CASE WHEN ${orders.paymentStatus} = 'paid' THEN 'refund_due' ELSE ${orders.paymentStatus} END`,
        cancelledAt: now(),
        expiresAt: null,
        updatedAt: now(),
      })
      .where(and(eq(orders.id, orderId), inArray(orders.status, [...OPEN_ORDER_STATUSES])))
      .returning({ id: orders.id });
  } else if (action === "refunded") {
    updated = await db
      .update(orders)
      .set({ paymentStatus: "refunded", updatedAt: now() })
      .where(and(eq(orders.id, orderId), eq(orders.paymentStatus, "refund_due")))
      .returning({ id: orders.id });
  }

  const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!order) throw new TransitionError("That order doesn't exist.");
  if (!updated.length) throw new TransitionError(`This order is ${describeStatus(order.status)}, so that can't be done. Refresh to see its latest state.`);
  return order;
}

/** Cancels the customer's own unpaid card order (e.g. they backed out of payment). */
export async function cancelUnpaidOrder(db: Database, token: string): Promise<boolean> {
  const updated = await db
    .update(orders)
    .set({ status: "cancelled", cancelReason: "Cancelled by the customer", cancelledAt: now(), expiresAt: null, updatedAt: now() })
    .where(and(eq(orders.token, token), eq(orders.status, "pending_payment")))
    .returning({ id: orders.id });
  return updated.length > 0;
}

/** Releases card orders whose payment didn't arrive in time. Returns the expired orders. */
export async function expireUnpaidOrders(db: Database, at = new Date()): Promise<{ id: number; number: string }[]> {
  return db
    .update(orders)
    .set({ status: "cancelled", cancelReason: "Payment wasn't completed in time", cancelledAt: now(), expiresAt: null, updatedAt: now() })
    .where(and(eq(orders.status, "pending_payment"), lte(orders.expiresAt, sqlTimestamp(at))))
    .returning({ id: orders.id, number: orders.number });
}

export async function listPendingCardOrders(db: Database): Promise<OrderRow[]> {
  return db.select().from(orders).where(eq(orders.status, "pending_payment")).orderBy(orders.id);
}

export function describeStatus(status: OrderStatus): string {
  return {
    pending_payment: "waiting for payment",
    placed: "placed",
    ready: "ready for pickup",
    picked_up: "picked up",
    cancelled: "cancelled",
  }[status];
}
