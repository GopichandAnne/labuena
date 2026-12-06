import type { Database } from "../db/index.ts";
import { applyPromotions } from "../promotions/engine.ts";
import { livePromotions } from "../promotions/store.ts";
import type { ComplianceSettings, DeliverySettings } from "../settings/store.ts";
import { priceCart, type CartRequestItem, type PricedCart } from "./cart.ts";
import { loadOrderableProducts } from "./store.ts";

/**
 * Prices a cart the way checkout and order placement both see it: current
 * prices and stock from the database, live promotions (and the entered
 * code), the delivery fee and minimum, and sales tax.
 */
export async function quoteCart(
  db: Database,
  items: CartRequestItem[],
  options: { taxBps: number; code: string | null; fulfillment: "pickup" | "delivery"; delivery: DeliverySettings; compliance: ComplianceSettings },
): Promise<PricedCart> {
  const [products, promotions] = await Promise.all([loadOrderableProducts(db, items.map((item) => item.sku)), livePromotions(db)]);
  return priceCart(items, products, options.taxBps, {
    promotions: (lines) => applyPromotions(lines, promotions, options.code, new Date(), { fulfillment: options.fulfillment }),
    delivery: options.fulfillment === "delivery" ? options.delivery : undefined,
    onlineModes: options.compliance.onlineModes,
  });
}
