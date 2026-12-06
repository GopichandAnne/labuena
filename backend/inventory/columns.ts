/**
 * The inventory spreadsheet's columns. Headers are matched loosely (case,
 * spacing and punctuation are ignored, and common alternatives are accepted),
 * so a sheet exported from a POS or typed by hand usually works as is.
 */
export type InventoryField =
  | "sku"
  | "name"
  | "category"
  | "brand"
  | "price"
  | "stock"
  | "status"
  | "image"
  | "description"
  | "tags"
  | "regulated"
  | "fdaAuthorized"
  | "madeIn";

export type InventoryColumn = {
  field: InventoryField;
  /** Header written by the template and the export. */
  header: string;
  required: boolean;
  /** Other headers that mean the same thing. */
  aliases: string[];
  /** One-line explanation for the Help sheet and the admin page. */
  help: string;
  example: string;
  /** Column width in the exported workbook, in characters. */
  width: number;
};

export const INVENTORY_COLUMNS: InventoryColumn[] = [
  {
    field: "sku",
    header: "SKU",
    required: true,
    aliases: ["item code", "item number", "item no", "item #", "product code", "product id", "id", "upc", "barcode", "plu", "itemcode", "upc code", "scan code"],
    help: "Your unique code for the product. Re-uploading a sheet updates the product with the same SKU, so never reuse one for a different product.",
    example: "GB-PULSE-X2-MIAMI-MINT",
    width: 26,
  },
  {
    field: "name",
    header: "Name",
    required: true,
    aliases: ["product", "product name", "item", "item name", "title", "item description name", "display name"],
    help: "Product name as customers should see it, including flavor or size.",
    example: "Geek Bar Pulse X2 50K · Miami Mint",
    width: 40,
  },
  {
    field: "category",
    header: "Category",
    required: true,
    aliases: ["department", "dept", "department name", "type", "category name", "sub department", "group"],
    help: "One of the categories on the Categories sheet. The name or the ID both work.",
    example: "Vapes",
    width: 20,
  },
  {
    field: "brand",
    header: "Brand",
    required: false,
    aliases: ["manufacturer", "make", "vendor"],
    help: "Used by the Brand filter in the catalog.",
    example: "Geek Bar",
    width: 18,
  },
  {
    field: "price",
    header: "Price",
    required: false,
    aliases: ["retail", "retail price", "price usd", "sale price", "unit price", "msrp", "selling price", "current price", "price 1"],
    help: "Price in dollars, like 24.99 or $24.99. Leave blank to show \"Call for price\".",
    example: "24.99",
    width: 10,
  },
  {
    field: "stock",
    header: "Stock",
    required: false,
    aliases: ["qty", "quantity", "on hand", "qty on hand", "quantity on hand", "inventory", "count", "qoh", "current qty", "stock qty", "available qty"],
    help: "Units on hand. 0 shows Sold out. Leave blank if you don't track stock for this item.",
    example: "12",
    width: 8,
  },
  {
    field: "status",
    header: "Status",
    required: false,
    aliases: ["visible", "active", "show", "online", "listed", "publish"],
    help: "Active (shown and orderable), Out of stock (shown, can't be ordered; customers can ask to be told when it's back) or Hidden. Blank means Active.",
    example: "Active",
    width: 10,
  },
  {
    field: "image",
    header: "Image",
    required: false,
    aliases: ["photo", "picture", "image url", "photo url", "image file", "image name", "img"],
    help: "Photo file names from Photos in the admin, or https:// links. Several photos: separate them with | (the first is the main photo). Leave blank to use photos named after the SKU: SKU.jpg, SKU-2.jpg, SKU-3.jpg.",
    example: "850006589178.webp | 850006589178-2.webp",
    width: 32,
  },
  {
    field: "description",
    header: "Description",
    required: false,
    aliases: ["details", "short description", "notes", "about", "item description"],
    help: "One short line shown under the name.",
    example: "Disposable device",
    width: 36,
  },
  {
    field: "tags",
    header: "Tags",
    required: false,
    aliases: ["keywords", "search terms", "flavors", "flavor"],
    help: "Extra search words, separated by commas.",
    example: "mint, menthol",
    width: 24,
  },
  {
    field: "regulated",
    header: "Type",
    required: false,
    aliases: ["product type", "regulated", "compliance type", "regulation"],
    help: "Vape, Tobacco, Hemp, Kratom or None. Blank uses the category (Vapes/Refills = Vape, Premium cigars = Tobacco, Botanicals = Hemp). Set Tobacco for shisha and Kratom for kratom.",
    example: "Vape",
    width: 10,
  },
  {
    field: "fdaAuthorized",
    header: "FDA authorized",
    required: false,
    aliases: ["fda", "fda authorised", "pmta", "fda approved", "authorized"],
    help: "Vapes only: Yes if this exact product is on FDA's list of authorized e-cigarettes. Vapes without Yes are kept off the website.",
    example: "Yes",
    width: 14,
  },
  {
    field: "madeIn",
    header: "Made in",
    required: false,
    aliases: ["country", "country of origin", "origin", "manufactured in", "country of manufacture"],
    help: "Vapes only: country of manufacture. Vapes made in China (or Hong Kong, Macau, Russia, Iran, North Korea, Cuba, Venezuela) are kept off the website (Texas SB 2024).",
    example: "USA",
    width: 12,
  },
];

export const INVENTORY_SHEET_NAME = "Inventory";

/** Lowercase letters and digits only, so "Qty On-Hand" and "qty on hand" match. */
export function headerKey(value: string): string {
  return value.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9#]+/g, "");
}

const columnsByKey = new Map<string, InventoryColumn>();
for (const column of INVENTORY_COLUMNS) {
  for (const name of [column.header, column.field, ...column.aliases]) {
    columnsByKey.set(headerKey(name), column);
  }
}

export function columnForHeader(header: string): InventoryColumn | undefined {
  return columnsByKey.get(headerKey(header));
}
