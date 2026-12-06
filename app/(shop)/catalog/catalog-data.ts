export type CatalogCategory = {
  id: string;
  name: string;
  eyebrow: string;
  description: string;
  image: string;
  alt: string;
  includes: string[];
  /** Other words accepted in the spreadsheet's Category column. */
  aliases: string[];
};

/** A product as the storefront sees it. `id` is the product's SKU. */
export type CatalogProduct = {
  id: string;
  name: string;
  categoryId: CatalogCategory["id"];
  brand?: string;
  description?: string;
  image?: string;
  priceCents?: number;
  /** Units on hand, or undefined when stock isn't tracked. */
  stock?: number;
  tags?: string[];
  /** Labels of live deals on this product, e.g. "20% off", "2 for $40". */
  deals?: string[];
  /** The single-unit price after a simple deal, when lower than priceCents. */
  salePriceCents?: number;
  /** Regulated type (see backend/compliance/rules.ts). Omitted for unregulated products. */
  regulated?: "ends" | "tobacco" | "hemp" | "kratom";
  /** Listed, but sold only in the shop (not orderable online). */
  inStoreOnly?: boolean;
  /** Show the FDA nicotine warning with this listing. */
  nicotineWarning?: boolean;
};

/** Up to this many units on hand shows "Only N left". */
export const LOW_STOCK_THRESHOLD = 5;

export const catalogCategories: CatalogCategory[] = [
  {
    id: "vapes",
    name: "Vapes",
    eyebrow: "Devices & flavor",
    description:
      "Disposable vapes and device kits.",
    image: "/images/vape.jpg",
    alt: "Black vape device surrounded by natural vapor",
    includes: ["Disposables", "Device kits"],
    aliases: ["vape", "disposables", "disposable", "devices", "device kits"],
  },
  {
    id: "refills",
    name: "Refills",
    eyebrow: "Replacement pods",
    description: "Pods for compatible vape kits. Batteries are sold separately.",
    image: "/images/catalog/foger-switch-pro-30k-pod-gummy-bear.webp",
    alt: "Foger Switch Pro replacement pod",
    includes: ["Replacement pods"],
    aliases: ["refill", "pods", "pod", "replacement pods"],
  },
  {
    id: "premium-cigars",
    name: "Premium cigars",
    eyebrow: "Humidor selection",
    description:
      "Humidor-kept classics, everyday favorites, and special-occasion sticks selected for every kind of smoke.",
    image: "/images/cigars.jpg",
    alt: "Premium cigar resting on a wooden humidor",
    includes: ["Everyday favorites", "Premium sticks", "Special occasions", "Accessories"],
    aliases: ["cigars", "cigar", "premium cigar"],
  },
  {
    id: "glass-hookah",
    name: "Glass & hookah",
    eyebrow: "Statement pieces",
    description:
      "Functional glass, standout hookahs, bowls, hoses, charcoal, and the details that complete a reliable setup.",
    image: "/images/hookah.jpg",
    alt: "Illuminated glass hookah in a lounge",
    includes: ["Functional glass", "Hookahs", "Bowls & hoses", "Charcoal"],
    aliases: ["glass", "hookah", "hookahs", "glass and hookah", "shisha", "charcoal"],
  },
  {
    id: "daily-essentials",
    name: "Daily essentials",
    eyebrow: "Everything else",
    description:
      "The dependable pieces you reach for most, ready for restocks, replacements, and last-minute runs.",
    image: "/images/glass.jpg",
    alt: "Hookah and accessories on a wooden table",
    includes: ["Papers & wraps", "Trays & grinders", "Lighters", "Storage & cleaning"],
    aliases: ["essentials", "accessories", "accessory", "papers", "lighters", "grinders"],
  },
  {
    id: "botanicals",
    name: "Botanicals & edibles",
    eyebrow: "Flower & gummies",
    description: "Reference listings for botanicals and edibles.",
    image: "",
    alt: "",
    includes: [],
    aliases: ["botanical", "edibles", "edible", "gummies", "kratom", "botanicals and edibles"],
  },
];

const categoryKey = (value: string) => value.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "");
const categoriesByKey = new Map<string, CatalogCategory>();
for (const category of catalogCategories) {
  for (const name of [category.id, category.name, ...category.aliases]) categoriesByKey.set(categoryKey(name), category);
}

/** Finds a category by its ID, name or one of its aliases, ignoring case and punctuation. */
export function findCategory(value: string): CatalogCategory | undefined {
  return categoriesByKey.get(categoryKey(value));
}
