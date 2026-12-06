import { eq, sql } from "drizzle-orm";
import { catalogCategories } from "../../app/(shop)/catalog/catalog-data.ts";
import type { Database } from "../db/index.ts";
import { settings } from "../db/schema.ts";

export type DeliverySettings = {
  enabled: boolean;
  /** Straight-line radius from the shop. */
  radiusMiles: number;
  feeCents: number;
  /** Orders at or above this (after discounts) deliver free; null = never free. */
  freeOverCents: number | null;
  minimumCents: number;
  /** Category IDs that may be delivered; everything else is pickup only. */
  categories: string[];
  /** Shown at checkout, e.g. "Deliveries daily 11am–9pm, usually within an hour." */
  note: string;
  shopLatitude: number;
  shopLongitude: number;
};

export type ImportSettings = {
  /** Email addresses allowed to send inventory reports (e.g. Modisoft's report sender). */
  allowedSenders: string[];
  /** full: products missing from the report are hidden; partial: only listed products change. */
  mode: "full" | "partial";
  /** Hold an automatic import for review if it would hide more than this share of listed products. */
  maxHiddenPercent: number;
};

export type ShopSettings = { delivery: DeliverySettings; imports: ImportSettings };

export const DEFAULT_SETTINGS: ShopSettings = {
  delivery: {
    enabled: false,
    radiusMiles: 5,
    feeCents: 499,
    freeOverCents: 5000,
    minimumCents: 2000,
    // Vapes, tobacco and hemp products start as pickup-only: delivering them is a
    // "delivery sale" with extra legal requirements (see README).
    categories: ["glass-hookah", "daily-essentials"],
    note: "",
    // 10014 N Lamar Blvd, Austin, TX 78753 (US Census geocoder).
    shopLatitude: 30.367824,
    shopLongitude: -97.694401,
  },
  imports: { allowedSenders: [], mode: "full", maxHiddenPercent: 20 },
};

export async function getSettings(db: Database): Promise<ShopSettings> {
  const rows = await db.select().from(settings);
  const stored = Object.fromEntries(rows.map((row) => [row.key, row.value])) as Partial<ShopSettings>;
  return {
    delivery: { ...DEFAULT_SETTINGS.delivery, ...(stored.delivery ?? {}) },
    imports: { ...DEFAULT_SETTINGS.imports, ...(stored.imports ?? {}) },
  };
}

export type SettingsErrors = Record<string, string>;

const cents = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(String(value).replace(/[$,\s]/g, ""));
  return Number.isFinite(number) && number >= 0 ? Math.round(number * 100) : NaN;
};

/** Validates delivery settings from the admin form (money in dollars). */
export function readDeliverySettings(body: unknown, current: DeliverySettings): { value: DeliverySettings | null; errors: SettingsErrors } {
  const input = (body ?? {}) as Record<string, unknown>;
  const errors: SettingsErrors = {};
  const radiusMiles = Number(input.radiusMiles);
  if (!Number.isFinite(radiusMiles) || radiusMiles <= 0 || radiusMiles > 50) errors.radiusMiles = "Enter a radius between 0.5 and 50 miles.";
  const feeCents = cents(input.fee);
  if (feeCents === null || Number.isNaN(feeCents)) errors.fee = "Enter a delivery fee (0 for free delivery).";
  const freeOverCents = cents(input.freeOver);
  if (Number.isNaN(freeOverCents)) errors.freeOver = "Enter a dollar amount, or leave blank.";
  const minimumCents = cents(input.minimum);
  if (minimumCents === null || Number.isNaN(minimumCents)) errors.minimum = "Enter a minimum order (0 for none).";
  const categories = Array.isArray(input.categories)
    ? input.categories.filter((id): id is string => typeof id === "string" && catalogCategories.some((category) => category.id === id))
    : [];
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 200) : "";
  if (Object.keys(errors).length) return { value: null, errors };
  return {
    value: {
      ...current,
      enabled: input.enabled === true,
      radiusMiles: Math.round(radiusMiles * 10) / 10,
      feeCents: feeCents!,
      freeOverCents: freeOverCents || null,
      minimumCents: minimumCents!,
      categories,
      note,
    },
    errors,
  };
}

export function readImportSettings(body: unknown): { value: ImportSettings | null; errors: SettingsErrors } {
  const input = (body ?? {}) as Record<string, unknown>;
  const errors: SettingsErrors = {};
  const raw = typeof input.allowedSenders === "string" ? input.allowedSenders.split(/[\s,;]+/) : Array.isArray(input.allowedSenders) ? input.allowedSenders : [];
  const allowedSenders = [...new Set(raw.filter((value): value is string => typeof value === "string").map((value) => value.trim().toLowerCase()).filter(Boolean))];
  if (allowedSenders.some((address) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address))) errors.allowedSenders = "Enter email addresses separated by commas.";
  const mode = input.mode === "partial" ? "partial" : "full";
  const maxHiddenPercent = Number(input.maxHiddenPercent);
  if (!Number.isFinite(maxHiddenPercent) || maxHiddenPercent < 0 || maxHiddenPercent > 100) errors.maxHiddenPercent = "Enter a percent from 0 to 100.";
  if (Object.keys(errors).length) return { value: null, errors };
  return { value: { allowedSenders, mode, maxHiddenPercent: Math.round(maxHiddenPercent) }, errors };
}

export async function saveSetting<K extends keyof ShopSettings>(db: Database, key: K, value: ShopSettings[K]): Promise<void> {
  await db
    .insert(settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: settings.key, set: { value: sql`excluded.value`, updatedAt: sql`CURRENT_TIMESTAMP` } });
}

export async function deleteSetting(db: Database, key: keyof ShopSettings): Promise<void> {
  await db.delete(settings).where(eq(settings.key, key));
}
