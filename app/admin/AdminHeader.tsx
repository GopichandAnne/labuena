/** Shared header for admin pages, with the section tabs and sign-out. */
type Section = "orders" | "inventory" | "promotions" | "settings";

const SECTIONS: { id: Section; label: string; href: string }[] = [
  { id: "orders", label: "Orders", href: "/admin/orders" },
  { id: "inventory", label: "Inventory", href: "/admin/inventory" },
  { id: "promotions", label: "Promotions", href: "/admin/promotions" },
  { id: "settings", label: "Settings", href: "/admin/settings" },
];

export default function AdminHeader({ title, current }: { title: string; current: Section }) {
  return (
    <header className="admin-header">
      <div>
        <p className="admin-eyebrow">La Buena Smoke &amp; Vape admin</p>
        <h1>{title}</h1>
        <nav className="admin-tabs" aria-label="Admin sections">
          {SECTIONS.map((section) => (
            <a key={section.id} href={section.href} aria-current={current === section.id ? "page" : undefined}>{section.label}</a>
          ))}
        </nav>
      </div>
      <nav>
        <a href="/catalog" target="_blank" rel="noreferrer">View catalog ↗</a>
        <form method="post" action="/api/admin/logout">
          <button className="admin-button" type="submit">Sign out</button>
        </form>
      </nav>
    </header>
  );
}
