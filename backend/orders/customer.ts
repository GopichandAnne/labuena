import { MINIMUM_AGE, ageFromBirthDate } from "../age/gate.ts";

/** Contact details for an order, validated. */
export type Customer = {
  name: string;
  phone: string;
  email: string | null;
  notes: string | null;
  /** Date of birth given at checkout, YYYY-MM-DD; staff compare it with the photo ID. */
  birthDate: string;
  /** Agreed to texts about this order. */
  smsOptIn: boolean;
};

export type CustomerErrors = Partial<Record<keyof Customer | "ageConfirmed", string>>;

const clean = (value: unknown, max: number) =>
  typeof value === "string" ? value.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";

/** "(512) 568-7868", "512.568.7868" or "+1 512 568 7868" -> "(512) 568-7868". */
export function normalizeUsPhone(value: string): string | null {
  const digits = value.replace(/\D/g, "");
  const national = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(national)) return null;
  return `(${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6)}`;
}

export function readCustomer(value: unknown, now = new Date()): { customer: Customer | null; errors: CustomerErrors } {
  const input = (value ?? {}) as Record<string, unknown>;
  const errors: CustomerErrors = {};

  const name = clean(input.name, 80);
  if (name.length < 2) errors.name = "Enter the name of the person picking up.";

  const phone = normalizeUsPhone(clean(input.phone, 30));
  if (!phone) errors.phone = "Enter a 10-digit US phone number so we can reach you about your order.";

  const emailText = clean(input.email, 120);
  const email = emailText || null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = "Enter a valid email address, or leave it blank.";

  const notes = (typeof input.notes === "string" ? input.notes.trim().slice(0, 500) : "") || null;

  // Every order, whatever is in it: the shop sells to adults 21 and over only.
  const birth = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean(input.birthDate, 10));
  const age = birth ? ageFromBirthDate(Number(birth[1]), Number(birth[2]), Number(birth[3]), now) : null;
  if (age === null) errors.birthDate = "Enter your date of birth.";
  else if (age < MINIMUM_AGE) errors.birthDate = `You must be ${MINIMUM_AGE} or older to order.`;

  if (input.ageConfirmed !== true) {
    errors.ageConfirmed = "Confirm that you're 21 or older and will bring a valid photo ID.";
  }

  return Object.keys(errors).length
    ? { customer: null, errors }
    : { customer: { name, phone: phone!, email, notes, birthDate: birth![0], smsOptIn: input.smsOptIn === true }, errors };
}
