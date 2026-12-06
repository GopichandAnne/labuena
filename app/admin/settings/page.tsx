import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { catalogCategories } from "../../(shop)/catalog/catalog-data.ts";
import AdminHeader from "../AdminHeader";
import { hasAdminSession } from "../session.ts";
import SettingsAdmin from "./SettingsAdmin";
import "../admin.css";
import "../promotions/promotions.css";

export const metadata: Metadata = { title: "Settings | Shop admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  if (!(await hasAdminSession())) redirect("/admin/login");
  return (
    <main className="admin">
      <AdminHeader title="Settings" current="settings" />
      <SettingsAdmin categories={catalogCategories.map(({ id, name }) => ({ id, name }))} />
    </main>
  );
}
