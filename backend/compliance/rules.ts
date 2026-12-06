/**
 * Compliance rules for selling regulated products online, from the research in
 * reports/Austin smoke shop online sales compliance.md (December 2026). Not
 * legal advice: have an attorney confirm before relying on any of it.
 */

/** How a product is regulated. Decides warnings, age checks and whether it can be ordered online. */
export const REGULATED_TYPES = ["ends", "tobacco", "hemp", "kratom", "none"] as const;
export type Regulated = (typeof REGULATED_TYPES)[number];

export const REGULATED_LABELS: Record<Regulated, string> = {
  ends: "Vape / e-cigarette (nicotine)",
  tobacco: "Tobacco (cigars, shisha)",
  hemp: "Hemp / THC / CBD",
  kratom: "Kratom",
  none: "Not regulated (accessories, glass, charcoal)",
};

/** The type a product gets from its category when the sheet doesn't say. */
export function defaultRegulated(categoryId: string): Regulated {
  if (categoryId === "vapes" || categoryId === "refills") return "ends";
  if (categoryId === "premium-cigars" || categoryId === "cigars-wraps") return "tobacco";
  if (categoryId === "botanicals" || categoryId === "thc-drinks") return "hemp";
  if (categoryId === "kratom" || categoryId === "kratom-drinks") return "kratom";
  return "none";
}

const key = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Reads the sheet's "Type" column: "vape", "E-cig", "shisha", "THC", "kratom", "accessory"… */
export function parseRegulated(value: string): Regulated | null {
  const text = key(value);
  if (!text) return null;
  if (/^(ends|vape|vapes|e cig|e cigarette|e cigarettes|e liquid|nicotine|pod|pods|disposable|disposables)$/.test(text)) return "ends";
  if (/^(tobacco|cigar|cigars|shisha|hookah tobacco|pipe tobacco|cigarillo|cigarillos)$/.test(text)) return "tobacco";
  if (/^(hemp|thc|cbd|delta 9|d9|delta 8|thca)$/.test(text)) return "hemp";
  if (/^(kratom)$/.test(text)) return "kratom";
  if (/^(none|accessory|accessories|glass|charcoal|other|n a|na)$/.test(text)) return "none";
  return null;
}

/**
 * Countries on the federal foreign-adversary list (15 CFR 791.4). Texas SB 2024
 * (Health & Safety Code §161.0876) makes it an offense to market, advertise,
 * sell or offer an e-cigarette product wholly or partly made in one of them.
 */
export const FOREIGN_ADVERSARIES = ["china", "hong kong", "macau", "cuba", "iran", "north korea", "russia", "venezuela"];

export function isForeignAdversary(country: string | null): boolean {
  if (!country) return false;
  const text = key(country);
  return FOREIGN_ADVERSARIES.some((name) => text === name || text.includes(name) || (name === "china" && /\b(prc|cn)\b/.test(text)));
}

/**
 * Why a product may not be listed online at all, or null if it may. Vapes must
 * be on FDA's list of authorized e-cigarettes and not be made in a
 * foreign-adversary country; listing one that isn't is itself "offering" it.
 */
export function listingBlock(product: { regulated: Regulated; fdaAuthorized: boolean | null; madeIn: string | null }): string | null {
  if (product.regulated !== "ends") return null;
  if (product.fdaAuthorized !== true) return "Not marked as FDA-authorized (FDA says only authorized e-cigarettes may be sold).";
  if (!product.madeIn) return "Country of manufacture is missing (Texas bans offering vapes made in China and other listed countries).";
  if (isForeignAdversary(product.madeIn)) return `Made in ${product.madeIn}: Texas SB 2024 makes offering it a Class A misdemeanor.`;
  return null;
}

/** How each type may be sold on the website (set in Admin → Settings). */
export type OnlineMode = "sell" | "in_store" | "hidden";
export type OnlineModes = Record<Exclude<Regulated, "none">, OnlineMode>;

/** Conservative defaults until the shop and its attorney decide otherwise. */
export const DEFAULT_ONLINE_MODES: OnlineModes = {
  // Online vape orders are "delivery sales": they need a commercial age/ID database
  // check before the order is accepted, which needs a verification vendor.
  ends: "in_store",
  // Premium cigars and shisha: 21+ with ID at handover.
  tobacco: "sell",
  // Delta-9 THC edibles face the federal hemp redefinition on Dec 11, 2026, and
  // need a $5,000/year DSHS registration: hidden until the attorney decides.
  hemp: "hidden",
  // Botanical kratom: 18+ in Texas; no concentrated 7-OH.
  kratom: "sell",
};

/** 21 CFR 1143.3: required on advertising for vapes, shisha and other covered tobacco products. */
export const NICOTINE_WARNING = "WARNING: This product contains nicotine. Nicotine is an addictive chemical.";

/** Types whose listings carry the FDA nicotine warning. Premium cigars are outside FDA rules since April 2026. */
export function needsNicotineWarning(regulated: Regulated, categoryId: string): boolean {
  return regulated === "ends" || (regulated === "tobacco" && categoryId !== "premium-cigars");
}

/** Texas Health & Safety Code §161.454(b): required with every e-cigarette delivery sale. */
export const TEXAS_ECIG_NOTICE =
  "E-cigarette sales to individuals younger than 21 are illegal under Texas law. E-cigarette sales are restricted to individuals who provide verifiable proof of age in accordance with Texas Health and Safety Code §161.453.";

/** 15 U.S.C. 376a(b)(1): on the outside of every vape delivery, on the same side as the address. */
export const PACT_LABEL =
  "CIGARETTES/NICOTINE/SMOKELESS TOBACCO: FEDERAL LAW REQUIRES THE PAYMENT OF ALL APPLICABLE EXCISE TAXES, AND COMPLIANCE WITH APPLICABLE LICENSING AND TAX-STAMPING OBLIGATIONS";

/** Every online order needs a 21+ photo ID check at hand-over, whatever is in it (shop policy; Texas law sets 18 for kratom). */
export function minimumAge(_regulated: Regulated): number {
  return 21;
}

/** Whether a promotion may make this type free (21 CFR 1140.16(d) bans free tobacco samples). */
export function canBeFree(regulated: Regulated): boolean {
  return regulated !== "ends" && regulated !== "tobacco";
}

/**
 * Whether promo codes may apply to this type on this order. Texas HSC
 * §161.087(b-1): tobacco and e-cigarette coupons may not be redeemable through
 * mail or courier delivery.
 */
export function codesAllowed(regulated: Regulated, fulfillment: "pickup" | "delivery"): boolean {
  return !(fulfillment === "delivery" && (regulated === "ends" || regulated === "tobacco"));
}
