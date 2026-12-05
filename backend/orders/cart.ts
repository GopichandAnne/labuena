/** What the browser sends: SKUs and quantities. Prices always come from the database. */
export type CartRequestItem = { sku: string; quantity: number };

export const MAX_LINES = 30;
export const MAX_QUANTITY_PER_LINE = 20;

export class CartError extends Error {}

/** Validates an untrusted cart, merging repeated SKUs. */
export function readCartItems(value: unknown): CartRequestItem[] {
  if (!Array.isArray(value)) throw new CartError("Your cart couldn't be read.");
  const merged = new Map<string, number>();
  for (const entry of value) {
    const { sku, quantity } = (entry ?? {}) as Record<string, unknown>;
    if (typeof sku !== "string" || !sku || sku.length > 64) throw new CartError("Your cart couldn't be read.");
    if (!Number.isInteger(quantity) || (quantity as number) < 1) throw new CartError("Your cart couldn't be read.");
    merged.set(sku, Math.min((merged.get(sku) ?? 0) + (quantity as number), MAX_QUANTITY_PER_LINE));
  }
  if (merged.size === 0) throw new CartError("Your cart is empty.");
  if (merged.size > MAX_LINES) throw new CartError(`Orders can have up to ${MAX_LINES} different products.`);
  return [...merged].map(([sku, quantity]) => ({ sku, quantity }));
}

/** A product as checkout sees it: listed, priced and how many can still be ordered. */
export type OrderableProduct = {
  sku: string;
  name: string;
  brand: string | null;
  image: string | null;
  priceCents: number | null;
  status: "active" | "hidden";
  /** Units not reserved by open orders, or null when stock isn't tracked. */
  available: number | null;
};

export type PricedLine = {
  sku: string;
  name: string;
  brand: string | null;
  image: string | null;
  unitPriceCents: number;
  quantity: number;
  lineTotalCents: number;
};

export type CartProblem = { sku: string; name?: string; message: string; available?: number };

export type PricedCart = {
  lines: PricedLine[];
  problems: CartProblem[];
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  /** Sales tax rate in basis points (825 = 8.25%). */
  taxBps: number;
};

/** Sales tax on a subtotal, rounded to the nearest cent. */
export function salesTax(subtotalCents: number, taxBps: number): number {
  return Math.round((subtotalCents * taxBps) / 10_000);
}

/**
 * Prices a cart against current products. Anything that can't be ordered as
 * asked (hidden, no price, not enough left) is reported as a problem and left
 * out of the totals; quantities are never silently changed.
 */
export function priceCart(items: CartRequestItem[], products: OrderableProduct[], taxBps: number): PricedCart {
  const bySku = new Map(products.map((product) => [product.sku, product]));
  const lines: PricedLine[] = [];
  const problems: CartProblem[] = [];

  for (const { sku, quantity } of items) {
    const product = bySku.get(sku);
    if (!product || product.status !== "active") {
      problems.push({ sku, name: product?.name, message: "This product is no longer available." });
    } else if (product.priceCents == null) {
      problems.push({ sku, name: product.name, message: "Call the shop for this product's price; it can't be ordered online." });
    } else if (product.available !== null && product.available < quantity) {
      problems.push({
        sku,
        name: product.name,
        available: Math.max(product.available, 0),
        message: product.available <= 0 ? "Sold out." : `Only ${product.available} left.`,
      });
    } else {
      lines.push({
        sku,
        name: product.name,
        brand: product.brand,
        image: product.image,
        unitPriceCents: product.priceCents,
        quantity,
        lineTotalCents: product.priceCents * quantity,
      });
    }
  }

  const subtotalCents = lines.reduce((total, line) => total + line.lineTotalCents, 0);
  const taxCents = salesTax(subtotalCents, taxBps);
  return { lines, problems, subtotalCents, taxCents, totalCents: subtotalCents + taxCents, taxBps };
}
