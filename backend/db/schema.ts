import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/**
 * One row per product the shop sells. The SKU from the inventory spreadsheet is
 * the primary key, so re-uploading a sheet updates products instead of
 * duplicating them. Products are never deleted by a sync, only hidden, so
 * future orders can always point back at what was bought.
 */
export const products = sqliteTable(
  "products",
  {
    sku: text("sku").primaryKey(),
    name: text("name").notNull(),
    categoryId: text("category_id").notNull(),
    brand: text("brand"),
    description: text("description"),
    /** Price in cents. Null shows "Call for price". */
    priceCents: integer("price_cents"),
    /** Units on hand. Null means stock is not tracked for this product. */
    stock: integer("stock"),
    /** "active" products are listed in the catalog; "hidden" ones are not. */
    status: text("status", { enum: ["active", "hidden"] }).notNull().default("active"),
    /** Listed but out of stock (the sheet's Status "Out of stock"): can't be ordered; customers can ask to be notified. */
    outOfStock: integer("out_of_stock", { mode: "boolean" }).notNull().default(false),
    /** What the spreadsheet's Image column said, kept so exports round-trip. */
    imageRef: text("image_ref"),
    /** The resolved URL or site path the storefront displays. */
    image: text("image"),
    /** JSON array of more photo URLs, after the main one. */
    gallery: text("gallery", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    /** JSON array of search tags. */
    tags: text("tags", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    /** Featured order: the product's row position in the last full sync. */
    sortOrder: integer("sort_order").notNull().default(0),
    /** How the product is regulated: ends (vapes), tobacco, hemp, kratom or none. See backend/compliance. */
    regulated: text("regulated", { enum: ["ends", "tobacco", "hemp", "kratom", "none"] }).notNull().default("none"),
    /** For vapes: on FDA's list of authorized e-cigarettes. */
    fdaAuthorized: integer("fda_authorized", { mode: "boolean" }),
    /** For vapes: country of manufacture (Texas bans offering vapes made in listed countries). */
    madeIn: text("made_in"),
    /** Why the product is kept off the website, when compliance rules block it. */
    complianceNote: text("compliance_note"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("products_status_sort_idx").on(table.status, table.sortOrder),
    index("products_category_idx").on(table.categoryId),
  ],
);

/** One row per spreadsheet applied from /admin/inventory. */
export const inventorySyncs = sqliteTable("inventory_syncs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  fileName: text("file_name").notNull(),
  /** "full": products missing from the file were hidden. "partial": they were left alone. */
  mode: text("mode", { enum: ["full", "partial"] }).notNull(),
  /** upload: from the admin page; email: an emailed report; api: the import URL. */
  source: text("source", { enum: ["upload", "email", "api"] }).notNull().default("upload"),
  /** applied, or held for review (with the reason in note and the file in R2 at fileKey). */
  status: text("status", { enum: ["applied", "held", "dismissed"] }).notNull().default("applied"),
  note: text("note"),
  fileKey: text("file_key"),
  rowCount: integer("row_count").notNull(),
  added: integer("added").notNull(),
  updated: integer("updated").notNull(),
  hidden: integer("hidden").notNull(),
  unchanged: integer("unchanged").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export type ProductRow = typeof products.$inferSelect;
export type NewProductRow = typeof products.$inferInsert;
export type InventorySyncRow = typeof inventorySyncs.$inferSelect;

/**
 * Online orders, collected in store. Items stay reserved (counted against
 * stock) while an order is open: pending_payment, placed or ready.
 */
export const ORDER_STATUSES = ["pending_payment", "placed", "ready", "picked_up", "cancelled"] as const;
export const OPEN_ORDER_STATUSES = ["pending_payment", "placed", "ready"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const orders = sqliteTable(
  "orders",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** Short code customers and staff read out, like "LB-7K3D9Q". */
    number: text("number").notNull().unique(),
    /** Unguessable token in the customer's order link. */
    token: text("token").notNull().unique(),
    status: text("status", { enum: ORDER_STATUSES }).notNull(),
    paymentMethod: text("payment_method", { enum: ["card", "pickup"] }).notNull(),
    /** For in-person payment: how the customer said they'll pay (cash, card, zelle, cashapp, venmo). */
    payIn: text("pay_in", { enum: ["cash", "card", "zelle", "cashapp", "venmo"] }),
    /** The shop's payment-app account shown to the customer when they ordered (e.g. "@LaBuena-ATX"). */
    payTo: text("pay_to"),
    paymentStatus: text("payment_status", { enum: ["unpaid", "paid", "refund_due", "refunded"] }).notNull().default("unpaid"),
    customerName: text("customer_name").notNull(),
    customerPhone: text("customer_phone").notNull(),
    customerEmail: text("customer_email"),
    notes: text("notes"),
    /** The customer agreed to texts about this order. */
    /** Date of birth given at checkout (YYYY-MM-DD); null on orders placed before it was asked. */
    customerBirthDate: text("customer_birth_date"),
    smsOptIn: integer("sms_opt_in", { mode: "boolean" }).notNull().default(false),
    fulfillment: text("fulfillment", { enum: ["pickup", "delivery"] }).notNull().default("pickup"),
    /** JSON: { line1, line2, city, state, zip } for delivery orders. */
    deliveryAddress: text("delivery_address", { mode: "json" }).$type<DeliveryAddress>(),
    /** Straight-line distance from the shop in hundredths of a mile. */
    deliveryDistance: integer("delivery_distance"),
    deliveryFeeCents: integer("delivery_fee_cents").notNull().default(0),
    /** Total of all promotion discounts. Totals: subtotal - discount + delivery fee + tax. */
    discountCents: integer("discount_cents").notNull().default(0),
    promoCode: text("promo_code"),
    subtotalCents: integer("subtotal_cents").notNull(),
    taxCents: integer("tax_cents").notNull(),
    totalCents: integer("total_cents").notNull(),
    /** Authorize.net transaction ID once paid. */
    transactionId: text("transaction_id"),
    /** When an unpaid card order is released, as "YYYY-MM-DD HH:MM:SS" UTC. */
    expiresAt: text("expires_at"),
    cancelReason: text("cancel_reason"),
    /** The ID check and signature recorded at pickup or delivery. */
    handover: text("handover", { mode: "json" }).$type<Handover>(),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    paidAt: text("paid_at"),
    readyAt: text("ready_at"),
    pickedUpAt: text("picked_up_at"),
    cancelledAt: text("cancelled_at"),
  },
  (table) => [index("orders_status_idx").on(table.status, table.createdAt)],
);

export const orderItems = sqliteTable(
  "order_items",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    orderId: integer("order_id").notNull().references(() => orders.id),
    sku: text("sku").notNull().references(() => products.sku),
    /** Name and price as they were when ordered. */
    name: text("name").notNull(),
    unitPriceCents: integer("unit_price_cents").notNull(),
    quantity: integer("quantity").notNull(),
    /** Snapshot for delivery-sale reports (brand and regulated type at the time of sale). */
    brand: text("brand"),
    regulated: text("regulated", { enum: ["ends", "tobacco", "hemp", "kratom", "none"] }).notNull().default("none"),
  },
  (table) => [index("order_items_order_idx").on(table.orderId), index("order_items_sku_idx").on(table.sku)],
);

export const NOTIFICATION_KINDS = ["placed", "ready", "cancelled"] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export const NOTIFICATION_CHANNELS = ["sms", "email"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

/**
 * Texts and emails about orders. One row per order, kind and channel, so a
 * message is never sent twice; failed sends are retried by the scheduled job.
 */
export const notifications = sqliteTable(
  "notifications",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    orderId: integer("order_id").notNull().references(() => orders.id),
    kind: text("kind", { enum: NOTIFICATION_KINDS }).notNull(),
    channel: text("channel", { enum: NOTIFICATION_CHANNELS }).notNull().default("sms"),
    /** Phone number (E.164) for texts, address for emails. The column name predates emails. */
    recipient: text("to_phone").notNull(),
    /** The text message, or for emails a JSON object with subject, html and text. */
    body: text("body").notNull(),
    /** pending: not sent yet; failed: will be retried; opted_out: the customer replied STOP. */
    status: text("status", { enum: ["pending", "sent", "failed", "opted_out"] }).notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    providerId: text("provider_id"),
    error: text("error"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    sentAt: text("sent_at"),
  },
  (table) => [
    uniqueIndex("notifications_order_kind_channel_unique").on(table.orderId, table.kind, table.channel),
    index("notifications_status_idx").on(table.status),
  ],
);

export type NotificationRow = typeof notifications.$inferSelect;

export type OrderRow = typeof orders.$inferSelect;
export type OrderItemRow = typeof orderItems.$inferSelect;

export type DeliveryAddress = { line1: string; line2: string | null; city: string; state: string; zip: string };

/** Promotion discounts applied to an order, as they were when ordered. */
export const orderDiscounts = sqliteTable("order_discounts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  orderId: integer("order_id").notNull().references(() => orders.id),
  /** The promotion it came from (no foreign key, so promotions can be deleted later). */
  promotionId: integer("promotion_id"),
  name: text("name").notNull(),
  amountCents: integer("amount_cents").notNull(),
});

export const PROMOTION_TYPES = ["percent_off", "amount_off", "sale_price", "bundle", "buy_get", "order_off"] as const;
export type PromotionType = (typeof PROMOTION_TYPES)[number];

/**
 * Deals the shop runs. Item deals apply to matching products automatically
 * (or with a code); "order_off" takes money off the whole order.
 *
 * - percent_off: percent off each unit
 * - amount_off: amountCents off each unit
 * - sale_price: each unit sells for amountCents
 * - bundle: any `quantity` matching units for amountCents ("2 for $40")
 * - buy_get: buy `quantity`, get `getQuantity` more at `percent` off (100 = free)
 * - order_off: amountCents or percent off the order, with an optional minimum
 */
export const promotions = sqliteTable("promotions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  type: text("type", { enum: PROMOTION_TYPES }).notNull(),
  percent: integer("percent"),
  amountCents: integer("amount_cents"),
  quantity: integer("quantity"),
  getQuantity: integer("get_quantity"),
  appliesTo: text("applies_to", { enum: ["all", "categories", "brands", "products"] }).notNull().default("all"),
  /** Category IDs, brand names or SKUs, depending on appliesTo. */
  targets: text("targets", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
  /** When set, the deal only applies after the customer enters this code. */
  code: text("code"),
  minSubtotalCents: integer("min_subtotal_cents"),
  /** "YYYY-MM-DD HH:MM:SS" UTC, or null for open-ended. */
  startsAt: text("starts_at"),
  endsAt: text("ends_at"),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export type PromotionRow = typeof promotions.$inferSelect;

/** Shop settings edited in /admin/settings (delivery, automatic imports). Values are JSON. */
export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value", { mode: "json" }).notNull(),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

/**
 * How POS departments (e.g. Modisoft's "VAPE", "LOTTERY") map to site
 * categories. A null category means items in that department aren't listed online.
 */
export const departmentMappings = sqliteTable("department_mappings", {
  /** Normalized department name (see headerKey). */
  department: text("department").primaryKey(),
  /** The department as it appeared in the file. */
  label: text("label").notNull(),
  categoryId: text("category_id"),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export type DepartmentMappingRow = typeof departmentMappings.$inferSelect;

/** What staff record when handing an order over (Texas HSC §161.453, PACT Act §376a). */
export type Handover = {
  idType: "drivers_license" | "state_id" | "passport" | "military_id";
  /** The customer is old enough per the ID (21+, or 18+ for kratom-only orders). */
  ageConfirmed: true;
  /** The name on the ID matches the order. */
  nameMatches: true;
  /** Who signed (delivery orders and orders with vapes). */
  signerName: string | null;
  /** R2 key of the captured signature image, if one was taken. */
  signatureKey: string | null;
  /** Staff member or driver who checked the ID. */
  checkedBy: string;
  at: string;
};

/**
 * "Tell me when it's back": a customer asked to hear once, by text or email,
 * when an out-of-stock product can be ordered again. Sent by the scheduled job.
 */
export const stockAlerts = sqliteTable(
  "stock_alerts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    sku: text("sku").notNull(),
    channel: text("channel", { enum: ["sms", "email"] }).notNull(),
    /** Phone number (E.164) for texts, address for emails. */
    recipient: text("recipient").notNull(),
    /** pending: waiting for the product; sent; failed: gave up; opted_out: the number replied STOP. */
    status: text("status", { enum: ["pending", "sent", "failed", "opted_out"] }).notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    sentAt: text("sent_at"),
  },
  (table) => [uniqueIndex("stock_alerts_sku_channel_recipient_unique").on(table.sku, table.channel, table.recipient)],
);

export type StockAlertRow = typeof stockAlerts.$inferSelect;
