/**
 * Returns a new cart with `delta` added to one line. Lines that reach zero are
 * removed, and a line never goes above `max` (the units in stock), if given.
 */
export function changeQuantity(cart: Record<string, number>, id: string, delta: number, max = Infinity) {
  const next = { ...cart };
  const quantity = Math.min((cart[id] ?? 0) + delta, max);
  if (quantity > 0) next[id] = quantity;
  else delete next[id];
  return next;
}
