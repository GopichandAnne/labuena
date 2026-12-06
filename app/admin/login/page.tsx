import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MIN_PASSWORD_LENGTH, adminPassword } from "../../../backend/auth/admin.ts";
import { hasAdminSession } from "../session.ts";
import "../admin.css";

export const metadata: Metadata = { title: "Sign in | Shop admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const messages: Record<string, string> = {
  password: "That password didn't work. Try again.",
  wait: "Too many attempts. Wait a minute and try again.",
  setup: `Admin sign-in isn't set up. Set the ADMIN_PASSWORD secret (at least ${MIN_PASSWORD_LENGTH} characters); see the README.`,
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (await hasAdminSession()) redirect("/admin/orders");
  const { error } = await searchParams;
  const message = typeof error === "string" ? messages[error] : adminPassword() ? undefined : messages.setup;

  return (
    <main className="admin admin-login">
      <form method="post" action="/api/admin/login" className="admin-card admin-login__card">
        <p className="admin-eyebrow">La Buena Smoke &amp; Vape</p>
        <h1>Shop admin</h1>
        <p className="admin-muted">Sign in to manage orders, inventory and photos.</p>
        {message && <p className="admin-alert admin-alert--error" role="alert">{message}</p>}
        <label className="admin-field">
          Password
          <input type="password" name="password" autoComplete="current-password" required autoFocus />
        </label>
        <button className="admin-button admin-button--primary" type="submit">Sign in</button>
      </form>
    </main>
  );
}
