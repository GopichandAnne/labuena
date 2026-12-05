import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { INVENTORY_COLUMNS } from "../../../backend/inventory/columns.ts";
import { hasAdminSession } from "../session.ts";
import InventoryAdmin from "./InventoryAdmin";
import "../admin.css";

export const metadata: Metadata = { title: "Inventory | Shop admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function InventoryPage() {
  if (!(await hasAdminSession())) redirect("/admin/login");

  return (
    <main className="admin">
      <header className="admin-header">
        <div>
          <p className="admin-eyebrow"># Smoke Shop admin</p>
          <h1>Inventory</h1>
        </div>
        <nav>
          <a href="/catalog" target="_blank" rel="noreferrer">View catalog ↗</a>
          <form method="post" action="/api/admin/logout">
            <button className="admin-button" type="submit">Sign out</button>
          </form>
        </nav>
      </header>
      <InventoryAdmin columns={INVENTORY_COLUMNS.map(({ header, required, help }) => ({ header, required, help }))} />
    </main>
  );
}
