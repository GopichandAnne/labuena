// Letters and digits that can't be confused when read aloud or handwritten.
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/** A short order number like "HS-7K3D9Q" (about 887 million possibilities). */
export function newOrderNumber(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return `HS-${[...bytes].map((byte) => ALPHABET[byte % ALPHABET.length]).join("")}`;
}

/** An unguessable token (192 bits) for the customer's order link. */
export function newOrderToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_");
}

/** "YYYY-MM-DD HH:MM:SS" in UTC: the format SQLite's CURRENT_TIMESTAMP uses, so values compare as text. */
export function sqlTimestamp(date: Date): string {
  return date.toISOString().slice(0, 19).replace("T", " ");
}
