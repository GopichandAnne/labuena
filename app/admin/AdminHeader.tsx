/** Shared header for admin pages, with the section tabs and sign-out. */
export default function AdminHeader({ title, current }: { title: string; current: "inventory" | "orders" }) {
  return (
    <header className="admin-header">
      <div>
        <p className="admin-eyebrow"># Smoke Shop admin</p>
        <h1>{title}</h1>
        <nav className="admin-tabs" aria-label="Admin sections">
          <a href="/admin/orders" aria-current={current === "orders" ? "page" : undefined}>Orders</a>
          <a href="/admin/inventory" aria-current={current === "inventory" ? "page" : undefined}>Inventory</a>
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
