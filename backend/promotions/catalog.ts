import type { CatalogProduct } from "../../app/(shop)/catalog/catalog-data.ts";
import type { PromotionRow } from "../db/schema.ts";
import { describePromotion, matchesProduct, singleUnitPrice } from "./engine.ts";

export type PublicDeal = { id: number; name: string; label: string };

/**
 * Adds deal badges and sale prices to catalog products. Deals that need a
 * code aren't advertised on products (the code is the point).
 */
export function withDeals(products: CatalogProduct[], promotions: PromotionRow[]): CatalogProduct[] {
  const itemDeals = promotions.filter((promotion) => promotion.type !== "order_off" && !promotion.code);
  return products.map((product) => {
    const deals = itemDeals.filter((promotion) => matchesProduct(promotion, { sku: product.id, categoryId: product.categoryId, brand: product.brand ?? null }));
    if (!deals.length) return product;
    const next: CatalogProduct = { ...product, deals: deals.map((deal) => describePromotion(deal)) };
    if (product.priceCents != null) {
      const sale = singleUnitPrice(product.priceCents, deals);
      if (sale < product.priceCents) next.salePriceCents = sale;
    }
    return next;
  });
}

/** Deals to advertise on the catalog banner. */
export function publicDeals(promotions: PromotionRow[]): PublicDeal[] {
  return promotions.filter((promotion) => !promotion.code).map((promotion) => ({ id: promotion.id, name: promotion.name, label: describePromotion(promotion) }));
}
