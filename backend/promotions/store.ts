import { desc, eq, sql } from "drizzle-orm";
import { catalogCategories } from "../../app/(shop)/catalog/catalog-data.ts";
import type { Database } from "../db/index.ts";
import { PROMOTION_TYPES, promotions, type PromotionRow, type PromotionType } from "../db/schema.ts";
import { sqlTimestamp } from "../orders/codes.ts";
import { isLive, normalizeCode } from "./engine.ts";

export type PromotionInput = Omit<PromotionRow, "id" | "createdAt" | "updatedAt">;
export type PromotionErrors = Partial<Record<keyof PromotionInput | "form", string>>;

export async function listPromotions(db: Database): Promise<PromotionRow[]> {
  return db.select().from(promotions).orderBy(desc(promotions.active), desc(promotions.id));
}

/** Promotions running right now. */
export async function livePromotions(db: Database, now = new Date()): Promise<PromotionRow[]> {
  return (await db.select().from(promotions).where(eq(promotions.active, true))).filter((promotion) => isLive(promotion, now));
}

const int = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? Math.round(value) : typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)) ? Math.round(Number(value)) : null);
const dollarsToCents = (value: unknown) => {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value.replace(/[$,\s]/g, "")) : NaN;
  return Number.isFinite(number) ? Math.round(number * 100) : null;
};
const dateValue = (value: unknown) => {
  if (typeof value !== "string" || !value.trim()) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : sqlTimestamp(date);
};

/**
 * Validates a promotion from the admin form. Money fields arrive in dollars
 * ("amount", "minSubtotal"); dates as ISO strings.
 */
export function readPromotionInput(body: unknown): { promotion: PromotionInput | null; errors: PromotionErrors } {
  const input = (body ?? {}) as Record<string, unknown>;
  const errors: PromotionErrors = {};
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 60) : "";
  if (!name) errors.name = "Give the promotion a name customers will see, like “Holiday sale”.";

  const type = input.type as PromotionType;
  if (!PROMOTION_TYPES.includes(type)) errors.type = "Choose a kind of deal.";

  const percent = int(input.percent);
  const amountCents = dollarsToCents(input.amount);
  const quantity = int(input.quantity);
  const getQuantity = int(input.getQuantity);
  const needPercent = (min: number) => {
    if (percent === null || percent < min || percent > 100) errors.percent = `Enter a percent from ${min} to 100.`;
  };
  const needAmount = () => {
    if (amountCents === null || amountCents <= 0) errors.amountCents = "Enter a dollar amount.";
  };

  if (type === "percent_off") needPercent(1);
  if (type === "amount_off" || type === "sale_price") needAmount();
  if (type === "bundle") {
    needAmount();
    if (quantity === null || quantity < 2 || quantity > 20) errors.quantity = "Enter how many items are in the bundle (2–20).";
  }
  if (type === "buy_get") {
    needPercent(1);
    if (quantity === null || quantity < 1 || quantity > 20) errors.quantity = "Enter how many the customer buys (1–20).";
    if (getQuantity === null || getQuantity < 1 || getQuantity > 20) errors.getQuantity = "Enter how many they get discounted (1–20).";
  }
  if (type === "order_off") {
    if (percent !== null && percent > 0) needPercent(1);
    else needAmount();
  }

  const appliesTo = type === "order_off" ? "all" : (input.appliesTo as PromotionInput["appliesTo"]);
  if (!["all", "categories", "brands", "products"].includes(appliesTo)) errors.appliesTo = "Choose what the deal applies to.";
  const targets = Array.isArray(input.targets)
    ? [...new Set(input.targets.filter((target): target is string => typeof target === "string").map((target) => target.trim()).filter(Boolean))].slice(0, 200)
    : [];
  if (appliesTo !== "all" && targets.length === 0) errors.targets = "Pick at least one category, brand or product.";
  if (appliesTo === "categories" && targets.some((target) => !catalogCategories.some((category) => category.id === target))) {
    errors.targets = "Unknown category.";
  }

  const code = normalizeCode(typeof input.code === "string" ? input.code : "") || null;
  if (code && !/^[A-Z0-9_-]{3,20}$/.test(code)) errors.code = "Codes are 3–20 letters, numbers, - or _.";

  const minSubtotalCents = dollarsToCents(input.minSubtotal);
  if (minSubtotalCents !== null && minSubtotalCents < 0) errors.minSubtotalCents = "The minimum can't be negative.";

  const startsAt = dateValue(input.startsAt);
  const endsAt = dateValue(input.endsAt);
  if (startsAt === undefined) errors.startsAt = "That start date isn't valid.";
  if (endsAt === undefined) errors.endsAt = "That end date isn't valid.";
  if (startsAt && endsAt && endsAt <= startsAt) errors.endsAt = "The end has to be after the start.";

  if (Object.keys(errors).length) return { promotion: null, errors };
  return {
    promotion: {
      name,
      type,
      percent: ["percent_off", "buy_get", "order_off"].includes(type) && percent ? percent : null,
      amountCents: ["amount_off", "sale_price", "bundle"].includes(type) || (type === "order_off" && !percent) ? amountCents : null,
      quantity: type === "bundle" || type === "buy_get" ? quantity : null,
      getQuantity: type === "buy_get" ? getQuantity : null,
      appliesTo,
      targets: appliesTo === "all" ? [] : targets,
      code,
      minSubtotalCents: minSubtotalCents || null,
      startsAt: startsAt ?? null,
      endsAt: endsAt ?? null,
      active: input.active !== false,
    },
    errors,
  };
}

export async function createPromotion(db: Database, promotion: PromotionInput): Promise<PromotionRow> {
  const [row] = await db.insert(promotions).values(promotion).returning();
  return row;
}

export async function updatePromotion(db: Database, id: number, promotion: PromotionInput): Promise<PromotionRow | null> {
  const [row] = await db.update(promotions).set({ ...promotion, updatedAt: sql`CURRENT_TIMESTAMP` }).where(eq(promotions.id, id)).returning();
  return row ?? null;
}

export async function deletePromotion(db: Database, id: number): Promise<boolean> {
  return (await db.delete(promotions).where(eq(promotions.id, id)).returning({ id: promotions.id })).length > 0;
}
