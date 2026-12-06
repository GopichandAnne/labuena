import { and, eq, gte, inArray, lt } from "drizzle-orm";
import { requireAdmin } from "../../../../../backend/auth/admin.ts";
import { ID_TYPE_LABELS } from "../../../../../backend/compliance/handover.ts";
import { getDb } from "../../../../../backend/db/index.ts";
import { orderItems, orders } from "../../../../../backend/db/schema.ts";
import { errorResponse } from "../../../../../backend/http.ts";

const csv = (value: unknown) => {
  const text = value == null ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/**
 * Monthly e-cigarette delivery-sales records (Texas Form 69-140 / PACT Act
 * reports): every completed online order with vape products in the month, one
 * row per product, sorted by city and ZIP. GET ?month=YYYY-MM.
 */
export async function GET(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;
  try {
    const month = new URL(request.url).searchParams.get("month") ?? "";
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return Response.json({ error: "Use ?month=YYYY-MM." }, { status: 400 });
    const [year, monthNumber] = month.split("-").map(Number);
    const start = `${month}-01 00:00:00`;
    const next = monthNumber === 12 ? `${year + 1}-01-01 00:00:00` : `${year}-${String(monthNumber + 1).padStart(2, "0")}-01 00:00:00`;

    const db = getDb();
    const completed = await db
      .select()
      .from(orders)
      .where(and(eq(orders.status, "picked_up"), gte(orders.pickedUpAt, start), lt(orders.pickedUpAt, next)));
    const items = completed.length
      ? await db.select().from(orderItems).where(and(inArray(orderItems.orderId, completed.map((order) => order.id)), eq(orderItems.regulated, "ends")))
      : [];

    const rows = items.map((item) => {
      const order = completed.find((candidate) => candidate.id === item.orderId)!;
      const address = order.deliveryAddress;
      return {
        date: order.pickedUpAt,
        order: order.number,
        name: order.customerName,
        street: address ? [address.line1, address.line2].filter(Boolean).join(", ") : "(picked up in store)",
        city: address?.city ?? "",
        state: address?.state ?? "TX",
        zip: address?.zip ?? "",
        phone: order.customerPhone,
        email: order.customerEmail ?? "",
        brand: item.brand ?? "",
        product: item.name,
        sku: item.sku,
        quantity: item.quantity,
        fulfillment: order.fulfillment,
        handedOverBy: order.handover?.checkedBy ?? "",
        idType: order.handover ? ID_TYPE_LABELS[order.handover.idType] : "",
        signedBy: order.handover?.signerName ?? "",
      };
    });
    rows.sort((a, b) => a.city.localeCompare(b.city) || a.zip.localeCompare(b.zip) || String(a.date).localeCompare(String(b.date)));

    const header = ["Date (UTC)", "Order", "Buyer name", "Street", "City", "State", "ZIP", "Phone", "Email", "Brand", "Product", "SKU", "Quantity", "Pickup/Delivery", "Handed over by", "ID checked", "Signed by"];
    const body = [header, ...rows.map((row) => Object.values(row))].map((line) => line.map(csv).join(",")).join("\r\n");
    return new Response(`${body}\r\n`, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="vape-delivery-sales-${month}.csv"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
