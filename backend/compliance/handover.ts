import type { Handover } from "../db/schema.ts";

export const ID_TYPES = ["drivers_license", "state_id", "passport", "military_id"] as const;
export const ID_TYPE_LABELS: Record<Handover["idType"], string> = {
  drivers_license: "Driver's license",
  state_id: "State ID card",
  passport: "Passport",
  military_id: "Military ID",
};

export class HandoverError extends Error {}

const MAX_SIGNATURE_BYTES = 300_000;

/** Signature images are PNG data URLs drawn on the hand-over screen. */
export function decodeSignature(dataUrl: unknown): Uint8Array | null {
  if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/png;base64,")) return null;
  const base64 = dataUrl.slice("data:image/png;base64,".length);
  if (base64.length > (MAX_SIGNATURE_BYTES * 4) / 3) return null;
  try {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    // PNG signature bytes.
    return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 ? bytes : null;
  } catch {
    return null;
  }
}

/**
 * Validates what staff entered at hand-over. A signature is required for
 * deliveries and for any order with vapes (Texas HSC §161.453(c) and PACT Act
 * §376a(b)(4) require an adult signature for delivery sales).
 */
export function readHandover(
  input: unknown,
  needsSignature: boolean,
): { handover: Omit<Handover, "signatureKey" | "at">; signature: Uint8Array | null } {
  const value = (input ?? {}) as Record<string, unknown>;
  const idType = value.idType as Handover["idType"];
  if (!ID_TYPES.includes(idType)) throw new HandoverError("Choose the type of photo ID you checked.");
  if (value.ageConfirmed !== true) throw new HandoverError("Confirm the ID shows the customer is old enough.");
  if (value.nameMatches !== true) throw new HandoverError("Confirm the name on the ID matches the order.");
  const checkedBy = typeof value.checkedBy === "string" ? value.checkedBy.trim().slice(0, 80) : "";
  if (checkedBy.length < 2) throw new HandoverError("Enter your name (who checked the ID).");
  const signerName = typeof value.signerName === "string" ? value.signerName.trim().slice(0, 80) || null : null;
  const signature = decodeSignature(value.signature);
  if (needsSignature) {
    if (!signerName) throw new HandoverError("Enter the name of the adult who signed.");
    if (!signature) throw new HandoverError("Get the customer's signature before handing over.");
  }
  return { handover: { idType, ageConfirmed: true, nameMatches: true, checkedBy, signerName }, signature };
}
