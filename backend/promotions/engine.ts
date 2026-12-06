import type { PromotionRow, PromotionType } from "../db/schema.ts";
import { canBeFree, codesAllowed, type Regulated } from "../compliance/rules.ts";

/** The promotion fields pricing needs (a PromotionRow fits). */
export type Promotion = Pick<
  PromotionRow,
  "id" | "name" | "type" | "percent" | "amountCents" | "quantity" | "getQuantity" | "appliesTo" | "targets" | "code" | "minSubtotalCents" | "startsAt" | "endsAt" | "active"
>;

export type PricingLine = { sku: string; categoryId: string; brand: string | null; unitPriceCents: number; quantity: number; regulated?: Regulated };

export type AppliedDiscount = { promotionId: number; name: string; amountCents: number; skus: string[] };

export type PromotionResult = {
  discounts: AppliedDiscount[];
  discountCents: number;
  /** The code the customer entered, once it actually saves them money. */
  appliedCode: string | null;
  /** Why an entered code didn't apply. */
  codeMessage: string | null;
};

export const normalizeCode = (code: string | null | undefined) => (code ?? "").trim().toUpperCase().replace(/\s+/g, "");

/** "YYYY-MM-DD HH:MM:SS" UTC, comparable with startsAt/endsAt. */
const stamp = (date: Date) => date.toISOString().slice(0, 19).replace("T", " ");

export function isLive(promotion: Pick<Promotion, "active" | "startsAt" | "endsAt">, now = new Date()): boolean {
  const at = stamp(now);
  return promotion.active && (!promotion.startsAt || promotion.startsAt <= at) && (!promotion.endsAt || promotion.endsAt > at);
}

export function matchesProduct(promotion: Pick<Promotion, "appliesTo" | "targets">, product: { sku: string; categoryId: string; brand: string | null }): boolean {
  const targets = promotion.targets.map((target) => target.toLowerCase());
  switch (promotion.appliesTo) {
    case "all": return true;
    case "categories": return targets.includes(product.categoryId.toLowerCase());
    case "brands": return !!product.brand && targets.includes(product.brand.toLowerCase());
    case "products": return targets.includes(product.sku.toLowerCase());
  }
}

type Unit = { sku: string; price: number; used: boolean };
type Plan = { discount: number; units: Unit[] };

/** What one item promotion would save on the units still free, and which units it would use. */
function planItemPromotion(promotion: Promotion, units: Unit[]): Plan {
  // Most expensive first, so bundles and "buy X get Y" use the units worth the most.
  const eligible = units.filter((unit) => !unit.used).sort((a, b) => b.price - a.price);
  const percent = Math.min(Math.max(promotion.percent ?? 0, 0), 100);
  const amount = Math.max(promotion.amountCents ?? 0, 0);
  const plan: Plan = { discount: 0, units: [] };
  const take = (unit: Unit, discount: number) => {
    plan.units.push(unit);
    plan.discount += discount;
  };

  switch (promotion.type as PromotionType) {
    case "percent_off":
      for (const unit of eligible) take(unit, Math.round((unit.price * percent) / 100));
      break;
    case "amount_off":
      for (const unit of eligible) take(unit, Math.min(amount, unit.price));
      break;
    case "sale_price":
      for (const unit of eligible) if (unit.price > amount) take(unit, unit.price - amount);
      break;
    case "bundle": {
      const size = Math.max(promotion.quantity ?? 0, 2);
      for (let index = 0; index + size <= eligible.length; index += size) {
        const group = eligible.slice(index, index + size);
        const regular = group.reduce((total, unit) => total + unit.price, 0);
        if (regular <= amount) continue;
        group.forEach((unit, position) => take(unit, position === 0 ? regular - amount : 0));
      }
      break;
    }
    case "buy_get": {
      const buy = Math.max(promotion.quantity ?? 0, 1);
      const get = Math.max(promotion.getQuantity ?? 0, 1);
      for (let index = 0; index + buy + get <= eligible.length; index += buy + get) {
        const group = eligible.slice(index, index + buy + get);
        // The cheapest `get` units in each group are the discounted ones.
        group.forEach((unit, position) => take(unit, position >= buy ? Math.round((unit.price * percent) / 100) : 0));
      }
      break;
    }
    default:
      break;
  }
  return plan;
}

/**
 * Applies live promotions to a cart. Item deals never stack on the same unit:
 * the deal saving the most is applied first, then the next best on the units
 * left, and so on. Then at most one order-wide deal (the best one) applies to
 * the discounted subtotal. Deals with a code apply only when that code is entered.
 */
export function applyPromotions(
  lines: PricingLine[],
  promotions: Promotion[],
  enteredCode: string | null,
  now = new Date(),
  { fulfillment = "pickup" }: { fulfillment?: "pickup" | "delivery" } = {},
): PromotionResult {
  const code = normalizeCode(enteredCode) || null;
  const subtotal = lines.reduce((total, line) => total + line.unitPriceCents * line.quantity, 0);
  const live = promotions.filter((promotion) => isLive(promotion, now) && (!promotion.code || normalizeCode(promotion.code) === code));
  const meetsMinimum = (promotion: Promotion, amount: number) => !promotion.minSubtotalCents || amount >= promotion.minSubtotalCents;

  const unitsBySku = new Map<string, Unit[]>();
  for (const line of lines) {
    unitsBySku.set(line.sku, Array.from({ length: line.quantity }, () => ({ sku: line.sku, price: line.unitPriceCents, used: false })));
  }
  // Compliance: no "free" tobacco or vapes (FDA free-sample ban), and no promo codes on
  // delivered tobacco or vapes (Texas HSC §161.087(b-1)).
  const eligible = (promotion: Promotion, line: PricingLine) => {
    const regulated = line.regulated ?? "none";
    if (promotion.type === "buy_get" && (promotion.percent ?? 0) >= 100 && !canBeFree(regulated)) return false;
    if (promotion.code && !codesAllowed(regulated, fulfillment)) return false;
    return true;
  };
  const unitsFor = (promotion: Promotion) =>
    lines.filter((line) => matchesProduct(promotion, line) && eligible(promotion, line)).flatMap((line) => unitsBySku.get(line.sku)!);

  const discounts: AppliedDiscount[] = [];
  let remaining = live.filter((promotion) => promotion.type !== "order_off" && meetsMinimum(promotion, subtotal));
  for (;;) {
    let best: { promotion: Promotion; plan: Plan } | null = null;
    for (const promotion of remaining) {
      const plan = planItemPromotion(promotion, unitsFor(promotion));
      if (plan.discount > 0 && (!best || plan.discount > best.plan.discount)) best = { promotion, plan };
    }
    if (!best) break;
    for (const unit of best.plan.units) unit.used = true;
    discounts.push({
      promotionId: best.promotion.id,
      name: best.promotion.name,
      amountCents: best.plan.discount,
      skus: [...new Set(best.plan.units.map((unit) => unit.sku))],
    });
    remaining = remaining.filter((promotion) => promotion !== best!.promotion);
  }

  const afterItems = subtotal - discounts.reduce((total, discount) => total + discount.amountCents, 0);
  let bestOrder: AppliedDiscount | null = null;
  for (const promotion of live.filter((candidate) => candidate.type === "order_off" && meetsMinimum(candidate, afterItems))) {
    const amount = promotion.percent
      ? Math.round((afterItems * Math.min(promotion.percent, 100)) / 100)
      : Math.min(promotion.amountCents ?? 0, afterItems);
    if (amount > 0 && (!bestOrder || amount > bestOrder.amountCents)) {
      bestOrder = { promotionId: promotion.id, name: promotion.name, amountCents: amount, skus: [] };
    }
  }
  if (bestOrder) discounts.push(bestOrder);

  const discountCents = discounts.reduce((total, discount) => total + discount.amountCents, 0);

  // Explain what happened to an entered code.
  let appliedCode: string | null = null;
  let codeMessage: string | null = null;
  if (code) {
    const withCode = promotions.filter((promotion) => promotion.code && normalizeCode(promotion.code) === code && isLive(promotion, now));
    const used = withCode.filter((promotion) => discounts.some((discount) => discount.promotionId === promotion.id));
    if (used.length) appliedCode = code;
    else if (withCode.length === 0) codeMessage = "That code isn't valid or has expired.";
    else {
      const short = withCode.find((promotion) => promotion.minSubtotalCents && subtotal < promotion.minSubtotalCents);
      codeMessage = short
        ? `Add $${((short.minSubtotalCents! - subtotal) / 100).toFixed(2)} more to use this code.`
        : "This code doesn't apply to the items in your cart, or a better deal is already applied.";
    }
  }

  return { discounts, discountCents, appliedCode, codeMessage };
}

const money = (cents: number) => `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;

/** Short customer-facing label, e.g. "20% off", "2 for $40", "Buy 2, get 1 free". */
export function describePromotion(promotion: Pick<Promotion, "type" | "percent" | "amountCents" | "quantity" | "getQuantity" | "minSubtotalCents">): string {
  const percent = promotion.percent ?? 0;
  const amount = promotion.amountCents ?? 0;
  switch (promotion.type as PromotionType) {
    case "percent_off": return `${percent}% off`;
    case "amount_off": return `${money(amount)} off`;
    case "sale_price": return `Sale ${money(amount)}`;
    case "bundle": return `${promotion.quantity} for ${money(amount)}`;
    case "buy_get":
      return `Buy ${promotion.quantity}, get ${promotion.getQuantity} ${percent >= 100 ? "free" : `${percent}% off`}`;
    case "order_off": {
      const off = percent ? `${percent}% off` : `${money(amount)} off`;
      return promotion.minSubtotalCents ? `${off} orders ${money(promotion.minSubtotalCents)}+` : `${off} your order`;
    }
  }
}

/** The price one unit sells for under simple automatic deals (for strike-through prices in the catalog). */
export function singleUnitPrice(priceCents: number, promotionsForProduct: Promotion[]): number {
  let best = priceCents;
  for (const promotion of promotionsForProduct) {
    if (promotion.code || promotion.minSubtotalCents) continue;
    const percent = Math.min(promotion.percent ?? 0, 100);
    const amount = promotion.amountCents ?? 0;
    const price =
      promotion.type === "percent_off" ? priceCents - Math.round((priceCents * percent) / 100) :
      promotion.type === "amount_off" ? Math.max(priceCents - amount, 0) :
      promotion.type === "sale_price" ? Math.min(priceCents, amount) :
      priceCents;
    best = Math.min(best, price);
  }
  return best;
}
