/**
 * Paying in person, at pickup or at the door: cash, card on the shop's Modisoft
 * terminal, or a payment app (Zelle, Cash App, Venmo) sent to the shop's account.
 * The customer picks one at checkout; staff collect it before handing over.
 */

export const PAY_IN_PERSON = ["cash", "card", "zelle", "cashapp", "venmo"] as const;
export type PayInPerson = (typeof PAY_IN_PERSON)[number];
export type PaymentApp = "zelle" | "cashapp" | "venmo";

export const PAY_LABELS: Record<PayInPerson, string> = {
  cash: "Cash",
  card: "Card (debit or credit)",
  zelle: "Zelle",
  cashapp: "Cash App",
  venmo: "Venmo",
};

/** Which ways to pay in person are offered. A payment app is offered when the shop's account is filled in. */
export type PaymentSettings = {
  cash: boolean;
  card: boolean;
  /** Email or phone the shop receives Zelle at. */
  zelle: string;
  /** $Cashtag. */
  cashapp: string;
  /** @username. */
  venmo: string;
};

export const DEFAULT_PAYMENT_SETTINGS: PaymentSettings = { cash: true, card: true, zelle: "", cashapp: "", venmo: "" };

export type PayOption = { id: PayInPerson; label: string; payTo: string | null };

export function payOptions(settings: PaymentSettings): PayOption[] {
  const options: PayOption[] = [];
  if (settings.cash) options.push({ id: "cash", label: PAY_LABELS.cash, payTo: null });
  if (settings.card) options.push({ id: "card", label: PAY_LABELS.card, payTo: null });
  for (const app of ["zelle", "cashapp", "venmo"] as const) {
    if (settings[app]) options.push({ id: app, label: PAY_LABELS[app], payTo: settings[app] });
  }
  return options;
}

/** The customer's choice, checked against what's offered. Defaults to the first option. */
export function readPayIn(value: unknown, settings: PaymentSettings): PayOption | null {
  const options = payOptions(settings);
  if (value === undefined || value === null || value === "") return options[0] ?? null;
  return options.find((option) => option.id === value) ?? null;
}

/** One line for receipts, texts and the order page: "Venmo to @labuena-atx". */
export function payInText(payIn: PayInPerson | null, payTo: string | null): string {
  if (!payIn) return "cash or card";
  return payTo ? `${PAY_LABELS[payIn]} to ${payTo}` : PAY_LABELS[payIn].replace(" (debit or credit)", "").toLowerCase();
}

const clean = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

export function readPaymentSettings(input: unknown): { value: PaymentSettings | null; errors: Record<string, string> } {
  const values = (input ?? {}) as Record<string, unknown>;
  const errors: Record<string, string> = {};
  let zelle = clean(values.zelle, 80);
  if (zelle) {
    const digits = zelle.replace(/\D/g, "");
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(zelle)) zelle = zelle.toLowerCase();
    else if (digits.length === 10 || (digits.length === 11 && digits.startsWith("1"))) {
      const national = digits.slice(-10);
      zelle = `(${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6)}`;
    } else errors.zelle = "Enter the email or US phone number your Zelle is registered to.";
  }
  let cashapp = clean(values.cashapp, 40).replace(/^\$?/, "$");
  if (cashapp === "$") cashapp = "";
  if (cashapp && !/^\$[A-Za-z][A-Za-z0-9_-]{0,19}$/.test(cashapp)) errors.cashapp = "Enter your $Cashtag, like $LaBuenaATX.";
  let venmo = clean(values.venmo, 40).replace(/^@?/, "@");
  if (venmo === "@") venmo = "";
  if (venmo && !/^@[A-Za-z0-9_-]{4,30}$/.test(venmo)) errors.venmo = "Enter your Venmo username, like @LaBuena-ATX.";
  const value: PaymentSettings = { cash: values.cash === true, card: values.card === true, zelle, cashapp, venmo };
  if (!payOptions(value).length) errors.cash = "Offer at least one way to pay.";
  return Object.keys(errors).length ? { value: null, errors } : { value, errors };
}
