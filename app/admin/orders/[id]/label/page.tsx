import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PACT_LABEL } from "../../../../../backend/compliance/rules.ts";
import { getDb } from "../../../../../backend/db/index.ts";
import { getOrderById } from "../../../../../backend/orders/store.ts";
import { hasAdminSession } from "../../../session.ts";
import PrintButton from "./PrintButton";
import "./label.css";

export const metadata: Metadata = { title: "Bag label | Shop admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * Printable bag label. Orders with vapes carry the PACT Act statement on the
 * same side as the address (15 U.S.C. 376a(b)(1)).
 */
export default async function LabelPage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await hasAdminSession())) redirect("/admin/login");
  const order = await getOrderById(getDb(), Number((await params).id));
  if (!order) notFound();
  const address = order.deliveryAddress;
  const hasVapes = order.items.some((item) => item.regulated === "ends");
  const restricted = order.items.some((item) => item.regulated !== "none");

  return (
    <main className="label-page">
      <PrintButton />
      <section className="label">
        <p className="label-number">{order.number}</p>
        <p className="label-to">{order.fulfillment === "delivery" ? "DELIVER TO" : "PICKUP"}</p>
        <p className="label-name">{order.customerName}</p>
        {address ? (
          <p className="label-address">
            {address.line1}{address.line2 ? `, ${address.line2}` : ""}<br />
            {address.city}, {address.state} {address.zip}
          </p>
        ) : (
          <p className="label-address">La Buena Smoke &amp; Vape, 10014 N Lamar Blvd, Austin, TX 78753</p>
        )}
        <p className="label-phone">{order.customerPhone}</p>
        {restricted && <p className="label-age">AGE-RESTRICTED: check photo ID (21+); name must match. {order.fulfillment === "delivery" ? "Adult signature required. Do not leave unattended." : ""}</p>}
        {hasVapes && <p className="label-pact">{PACT_LABEL}</p>}
        <p className="label-items">{order.items.reduce((total, item) => total + item.quantity, 0)} item(s)</p>
      </section>
    </main>
  );
}
