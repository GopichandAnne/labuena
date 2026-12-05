import type { Metadata } from "next";
import { redirect } from "next/navigation";
import AdminHeader from "../AdminHeader";
import { hasAdminSession } from "../session.ts";
import OrdersAdmin from "./OrdersAdmin";
import "../admin.css";
import "./orders.css";

export const metadata: Metadata = { title: "Orders | Shop admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function OrdersPage() {
  if (!(await hasAdminSession())) redirect("/admin/login");
  return (
    <main className="admin">
      <AdminHeader title="Orders" current="orders" />
      <OrdersAdmin />
    </main>
  );
}
