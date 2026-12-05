import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { INVENTORY_COLUMNS } from "../../../backend/inventory/columns.ts";
import { hasAdminSession } from "../session.ts";
import AdminHeader from "../AdminHeader";
import InventoryAdmin from "./InventoryAdmin";
import "../admin.css";

export const metadata: Metadata = { title: "Inventory | Shop admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function InventoryPage() {
  if (!(await hasAdminSession())) redirect("/admin/login");

  return (
    <main className="admin">
      <AdminHeader title="Inventory" current="inventory" />
      <InventoryAdmin columns={INVENTORY_COLUMNS.map(({ header, required, help }) => ({ header, required, help }))} />
    </main>
  );
}
