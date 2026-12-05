/** The cart is kept in the browser (localStorage) so it survives page loads and checkout. */
const STORAGE_KEY = "hs-cart-v1";
const MAX_LINES = 30;
const MAX_QUANTITY = 20;

export type Cart = Record<string, number>;

/** Keeps only well-formed lines; anything else in storage is ignored. */
export function sanitizeCart(value: unknown): Cart {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const cart: Cart = {};
  for (const [sku, quantity] of Object.entries(value).slice(0, MAX_LINES)) {
    if (sku.length <= 64 && Number.isInteger(quantity) && (quantity as number) > 0) {
      cart[sku] = Math.min(quantity as number, MAX_QUANTITY);
    }
  }
  return cart;
}

export function readStoredCart(): Cart {
  try {
    return sanitizeCart(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}"));
  } catch {
    return {};
  }
}

export function writeStoredCart(cart: Cart): void {
  try {
    if (Object.keys(cart).length) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cart));
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage can be full or disabled (private mode); the cart still works for this page.
  }
}

export function cartItems(cart: Cart): { sku: string; quantity: number }[] {
  return Object.entries(cart).map(([sku, quantity]) => ({ sku, quantity }));
}
