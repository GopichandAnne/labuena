import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { catalogCategories } from "../../(shop)/catalog/catalog-data.ts";
import AdminHeader from "../AdminHeader";
import { hasAdminSession } from "../session.ts";
import PromotionsAdmin from "./PromotionsAdmin";
import "../admin.css";
import "./promotions.css";

export const metadata: Metadata = { title: "Promotions | Shop admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function PromotionsPage() {
  if (!(await hasAdminSession())) redirect("/admin/login");
  return (
    <main className="admin">
      <AdminHeader title="Promotions" current="promotions" />
      <PromotionsAdmin categories={catalogCategories.map(({ id, name }) => ({ id, name }))} />
    </main>
  );
}
