import { eq, sql } from "drizzle-orm";
import { catalogCategories } from "../../app/(shop)/catalog/catalog-data.ts";
import type { Database } from "../db/index.ts";
import { settings } from "../db/schema.ts";
import { DEFAULT_ONLINE_MODES, type OnlineMode, type OnlineModes } from "../compliance/rules.ts";
import { DEFAULT_PAYMENT_SETTINGS, type PaymentSettings } from "../payments/in-person.ts";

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

export type ComplianceSettings = {
  /** Per product type: sell online, show but sell in store only, or don't show online. */
  onlineModes: OnlineModes;
  /**
   * Commercial age/identity database used before accepting online vape orders
   * (Texas HSC §161.453(c), PACT Act §376a(b)(4)). "none" until a vendor is integrated.
   */
  ageVerification: "none";
  /** The HSC §161.456 delivery-seller statement has been filed with the Comptroller. */
  deliverySellerStatementFiled: boolean;
};

export type ShopSettings = { delivery: DeliverySettings; imports: ImportSettings; compliance: ComplianceSettings; payments: PaymentSettings };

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
  compliance: { onlineModes: DEFAULT_ONLINE_MODES, ageVerification: "none", deliverySellerStatementFiled: false },
  payments: DEFAULT_PAYMENT_SETTINGS,
};

export async function getSettings(db: Database): Promise<ShopSettings> {
  const rows = await db.select().from(settings);
  const stored = Object.fromEntries(rows.map((row) => [row.key, row.value])) as Partial<ShopSettings>;
  return {
    delivery: { ...DEFAULT_SETTINGS.delivery, ...(stored.delivery ?? {}) },
    imports: { ...DEFAULT_SETTINGS.imports, ...(stored.imports ?? {}) },
    compliance: {
      ...DEFAULT_SETTINGS.compliance,
      ...(stored.compliance ?? {}),
      onlineModes: { ...DEFAULT_SETTINGS.compliance.onlineModes, ...(stored.compliance?.onlineModes ?? {}) },
    },
    payments: { ...DEFAULT_SETTINGS.payments, ...(stored.payments ?? {}) },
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

const MODES: OnlineMode[] = ["sell", "in_store", "hidden"];

/**
 * Validates compliance settings. Vapes can only be sold online once an age/ID
 * verification vendor is set up and the delivery-seller statement is filed.
 */
export function readComplianceSettings(body: unknown, current: ComplianceSettings): { value: ComplianceSettings | null; errors: SettingsErrors } {
  const input = (body ?? {}) as Record<string, unknown>;
  const modesInput = (input.onlineModes ?? {}) as Record<string, unknown>;
  const errors: SettingsErrors = {};
  const onlineModes = { ...current.onlineModes };
  for (const type of Object.keys(onlineModes) as (keyof OnlineModes)[]) {
    const mode = modesInput[type];
    if (mode === undefined) continue;
    if (!MODES.includes(mode as OnlineMode)) errors[type] = "Choose how this type is sold online.";
    else onlineModes[type] = mode as OnlineMode;
  }
  const deliverySellerStatementFiled = input.deliverySellerStatementFiled === true;
  if (onlineModes.ends === "sell") {
    if (current.ageVerification === "none") {
      errors.ends = "Online vape orders need a commercial age/ID verification service before the order is accepted (Texas HSC §161.453, PACT Act). Keep vapes in-store only until one is set up.";
    } else if (!deliverySellerStatementFiled) {
      errors.ends = "File the delivery-seller statement with the Comptroller (HSC §161.456) before selling vapes online.";
    }
  }
  if (Object.keys(errors).length) return { value: null, errors };
  return { value: { ...current, onlineModes, deliverySellerStatementFiled }, errors };
}
