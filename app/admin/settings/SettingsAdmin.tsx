"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { DepartmentMappingRow } from "../../../backend/db/schema.ts";
import type { ShopSettings } from "../../../backend/settings/store.ts";
import { REGULATED_LABELS, type OnlineMode } from "../../../backend/compliance/rules.ts";

const MODE_LABELS: Record<OnlineMode, string> = {
  sell: "Sell online (pickup and delivery)",
  in_store: "Show online, sell in store only",
  hidden: "Don't show online",
};

const TYPE_NOTES: Record<"ends" | "tobacco" | "hemp" | "kratom", string> = {
  ends: "Online vape orders are “delivery sales” even when picked up: they need a commercial age/ID database check before the order is accepted, the Texas delivery-seller statement, an adult signature at handover and monthly reports. Selling online is locked until an age-verification service is connected. Only FDA-authorized vapes not made in China (or other listed countries) can be listed at all.",
  tobacco: "Premium cigars and shisha: 21+ with photo ID at pickup or the door. Shisha listings carry the FDA nicotine warning.",
  hemp: "Delta-9/CBD consumables need a DSHS retail registration ($5,000/year) and an ID check before each sale. The federal hemp redefinition takes effect Dec 11, 2026: ask your attorney before showing these online.",
  kratom: "Botanical kratom only (18+ in Texas). No concentrated 7-OH products and no health claims.",
};

type Category = { id: string; name: string };
const RESTRICTED = new Set(["vapes", "refills", "premium-cigars", "cigars-wraps", "botanicals", "thc-drinks", "kratom", "kratom-drinks"]);

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, headers: { "content-type": "application/json", ...init?.headers } });
  if (response.status === 401) {
    window.location.assign("/admin/login");
    throw new Error("Your session has ended.");
  }
  const body = (await response.json().catch(() => ({}))) as T & { error?: string; fieldErrors?: Record<string, string> };
  if (!response.ok) throw Object.assign(new Error(body.error ?? `The server answered ${response.status}.`), { fieldErrors: body.fieldErrors ?? {} });
  return body;
}

const dollars = (cents: number | null) => (cents == null ? "" : (cents / 100).toFixed(2));

export default function SettingsAdmin({ categories }: { categories: Category[] }) {
  const [settings, setSettings] = useState<ShopSettings | null>(null);
  const [mappings, setMappings] = useState<DepartmentMappingRow[]>([]);
  const [message, setMessage] = useState<{ section: string; text: string; error?: boolean } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [newDepartment, setNewDepartment] = useState({ department: "", categoryId: "none" });

  const load = useCallback(async () => {
    const [{ settings: loaded }, { mappings: list }] = await Promise.all([
      api<{ settings: ShopSettings }>("/api/admin/settings"),
      api<{ mappings: DepartmentMappingRow[] }>("/api/admin/departments"),
    ]);
    setSettings(loaded);
    setMappings(list);
  }, []);

  useEffect(() => {
    // Load once on mount; state is only set after the requests finish.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load().catch((error) => setMessage({ section: "page", text: (error as Error).message, error: true }));
  }, [load]);

  async function saveSection(section: "delivery" | "imports" | "compliance" | "payments", event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const values =
      section === "payments"
        ? { cash: form.get("cash") === "on", card: form.get("card") === "on", zelle: form.get("zelle"), cashapp: form.get("cashapp"), venmo: form.get("venmo") }
        : section === "compliance"
        ? {
            onlineModes: Object.fromEntries((["ends", "tobacco", "hemp", "kratom"] as const).map((type) => [type, form.get(`mode-${type}`)])),
            deliverySellerStatementFiled: form.get("statementFiled") === "on",
          }
        : section === "delivery"
        ? {
            enabled: form.get("enabled") === "on",
            radiusMiles: form.get("radiusMiles"),
            fee: form.get("fee"),
            freeOver: form.get("freeOver"),
            minimum: form.get("minimum"),
            categories: form.getAll("categories"),
            note: form.get("note"),
          }
        : { allowedSenders: form.get("allowedSenders"), mode: form.get("mode"), maxHiddenPercent: form.get("maxHiddenPercent") };
    setErrors({});
    try {
      const { settings: saved } = await api<{ settings: ShopSettings }>("/api/admin/settings", { method: "POST", body: JSON.stringify({ section, values }) });
      setSettings(saved);
      setMessage({ section, text: "Saved." });
    } catch (error) {
      setErrors((error as { fieldErrors?: Record<string, string> }).fieldErrors ?? {});
      setMessage({ section, text: (error as Error).message, error: true });
    }
  }

  async function saveMapping(department: string, categoryId: string) {
    try {
      const { mappings: list } = await api<{ mappings: DepartmentMappingRow[] }>("/api/admin/departments", {
        method: "POST",
        body: JSON.stringify({ mappings: [{ department, categoryId: categoryId === "none" ? null : categoryId }] }),
      });
      setMappings(list);
      setMessage({ section: "departments", text: `Saved ${department}.` });
    } catch (error) {
      setMessage({ section: "departments", text: (error as Error).message, error: true });
    }
  }

  async function removeMapping(department: string) {
    const { mappings: list } = await api<{ mappings: DepartmentMappingRow[] }>("/api/admin/departments", { method: "POST", body: JSON.stringify({ remove: department }) });
    setMappings(list);
  }

  if (!settings) return <p className="admin-muted">{message?.text ?? "Loading…"}</p>;
  const { delivery, imports, compliance } = settings;
  const note = (section: string) =>
    message?.section === section && <p className={`admin-alert ${message.error ? "admin-alert--error" : "admin-alert--success"}`} role="status">{message.text}</p>;
  const fieldError = (key: string) => errors[key] && <small className="promo-error">{errors[key]}</small>;
  const categoryName = new Map(categories.map((category) => [category.id, category.name]));

  return (
    <div className="admin-body">
      <form className="admin-card promo-form" onSubmit={(event) => saveSection("compliance", event)} key={`compliance-${JSON.stringify(compliance)}`}>
        <h2>Compliance: what can be sold online</h2>
        <p className="admin-muted">
          Based on the compliance report (December 2026). It isn’t legal advice; have your attorney confirm these choices.
          Everything else (glass, papers, charcoal, accessories) sells online normally behind the 21+ gate.
        </p>
        {(["ends", "tobacco", "hemp", "kratom"] as const).map((type) => (
          <div key={type} className="compliance-row">
            <label className="admin-field">
              {REGULATED_LABELS[type]}
              <select className="admin-select" name={`mode-${type}`} defaultValue={compliance.onlineModes[type]}>
                {(Object.keys(MODE_LABELS) as OnlineMode[]).map((mode) => (
                  <option key={mode} value={mode} disabled={type === "ends" && mode === "sell" && compliance.ageVerification === "none"}>
                    {MODE_LABELS[mode]}{type === "ends" && mode === "sell" && compliance.ageVerification === "none" ? " (needs age verification)" : ""}
                  </option>
                ))}
              </select>
              {fieldError(type)}
            </label>
            <p className="admin-muted">{TYPE_NOTES[type]}</p>
          </div>
        ))}
        <label className="admin-check">
          <input type="checkbox" name="statementFiled" defaultChecked={compliance.deliverySellerStatementFiled} />
          <span>We filed the delivery-seller statement with the Texas Comptroller (Health &amp; Safety Code §161.456).</span>
        </label>
        <p className="admin-muted">Age/ID verification service for online vape orders: <b>{compliance.ageVerification === "none" ? "not connected" : compliance.ageVerification}</b>.</p>
        {note("compliance")}
        <div className="admin-actions"><button className="admin-button admin-button--primary" type="submit">Save compliance settings</button></div>
      </form>

      <form className="admin-card promo-form" onSubmit={(event) => saveSection("payments", event)} key={`payments-${JSON.stringify(settings.payments)}`}>
        <h2>Paying at pickup or delivery</h2>
        <p className="admin-muted">Customers choose one of these at checkout. Staff see the choice on the order and confirm payment before handing it over.</p>
        <label className="admin-check"><input type="checkbox" name="cash" defaultChecked={settings.payments.cash} /> <span>Cash</span></label>
        <label className="admin-check"><input type="checkbox" name="card" defaultChecked={settings.payments.card} /> <span>Card on the Modisoft terminal</span></label>
        {fieldError("cash")}
        <div className="promo-row">
          <label className="admin-field">Zelle (email or phone)<input name="zelle" defaultValue={settings.payments.zelle} placeholder="payments@labuena.com" />{fieldError("zelle")}</label>
          <label className="admin-field">Cash App ($Cashtag)<input name="cashapp" defaultValue={settings.payments.cashapp} placeholder="$LaBuenaATX" />{fieldError("cashapp")}</label>
          <label className="admin-field">Venmo (@username)<input name="venmo" defaultValue={settings.payments.venmo} placeholder="@LaBuena-ATX" />{fieldError("venmo")}</label>
        </div>
        <p className="admin-muted">Leave an app blank to not offer it. Check each app&apos;s terms for business use and for tobacco or kratom sales; accounts that break them can be frozen.</p>
        {note("payments")}
        <button className="admin-button admin-button--primary" type="submit">Save payment options</button>
      </form>

      <form className="admin-card promo-form" onSubmit={(event) => saveSection("delivery", event)} key={`delivery-${JSON.stringify(delivery)}`}>
        <h2>Delivery</h2>
        <p className="admin-muted">Customers within the radius (straight line from the shop) can choose delivery at checkout. They pay in person on delivery.</p>
        <label className="admin-check">
          <input type="checkbox" name="enabled" defaultChecked={delivery.enabled} />
          <span><b>Offer delivery</b></span>
        </label>
        <div className="promo-row">
          <label className="admin-field">Radius (miles)<input name="radiusMiles" inputMode="decimal" defaultValue={delivery.radiusMiles} />{fieldError("radiusMiles")}</label>
          <label className="admin-field">Delivery fee ($)<input name="fee" inputMode="decimal" defaultValue={dollars(delivery.feeCents)} />{fieldError("fee")}</label>
          <label className="admin-field">Free delivery over ($, optional)<input name="freeOver" inputMode="decimal" defaultValue={dollars(delivery.freeOverCents)} />{fieldError("freeOver")}</label>
          <label className="admin-field">Minimum order ($)<input name="minimum" inputMode="decimal" defaultValue={dollars(delivery.minimumCents)} />{fieldError("minimum")}</label>
        </div>
        <fieldset className="promo-targets">
          <legend>Categories that can be delivered</legend>
          <div className="promo-chips">
            {categories.map((category) => (
              <label key={category.id}>
                <input type="checkbox" name="categories" value={category.id} defaultChecked={delivery.categories.includes(category.id)} /> {category.name}
                {RESTRICTED.has(category.id) && " ⚠️"}
              </label>
            ))}
          </div>
          <p className="admin-muted">
            ⚠️ Delivering vapes, e-liquids, cigars and other tobacco is a “delivery sale” under the federal PACT Act: register with the ATF and the
            Texas Comptroller, verify age against a commercial database when the order is placed, and check ID and get an adult signature at the door.
            Hemp/THC products have their own Texas rules. Confirm with your attorney before turning these on. Everything else stays pickup only.
          </p>
        </fieldset>
        <label className="admin-field">Note shown at checkout (optional)<input name="note" maxLength={200} defaultValue={delivery.note} placeholder="Deliveries daily 11am–9pm, usually within an hour." /></label>
        {note("delivery")}
        <div className="admin-actions"><button className="admin-button admin-button--primary" type="submit">Save delivery settings</button></div>
      </form>

      <form className="admin-card promo-form" onSubmit={(event) => saveSection("imports", event)} key={`imports-${JSON.stringify(imports)}`}>
        <h2>Automatic inventory import</h2>
        <p className="admin-muted">
          Have your POS (e.g. a scheduled Modisoft item report) email the inventory file to your inventory address, or post it to the import URL.
          It’s applied automatically, unless something looks off; then it waits for you under Inventory.
        </p>
        <ol className="admin-steps">
          <li>In Cloudflare, turn on <b>Email Routing</b> for your domain and route an address like <code>inventory@yourshop.com</code> to this site’s Worker.</li>
          <li>In Modisoft Insights, schedule the item/inventory report (Excel or CSV, with item code, name, department, price and quantity on hand) to email that address.</li>
          <li>List the address the reports come <i>from</i> below. Mail from anyone else is refused.</li>
        </ol>
        <label className="admin-field">
          Allowed senders (comma separated)
          <input name="allowedSenders" defaultValue={imports.allowedSenders.join(", ")} placeholder="reports@modisoft.com, you@yourshop.com" />
          {fieldError("allowedSenders")}
        </label>
        <div className="promo-row">
          <label className="admin-field">
            The report is…
            <select name="mode" defaultValue={imports.mode} className="admin-select">
              <option value="full">My complete product list (hide products not in it)</option>
              <option value="partial">Only some products (change just those)</option>
            </select>
          </label>
          <label className="admin-field">
            Hold for review if it would hide more than (%)
            <input name="maxHiddenPercent" inputMode="numeric" defaultValue={imports.maxHiddenPercent} />
            {fieldError("maxHiddenPercent")}
          </label>
        </div>
        <p className="admin-muted">
          Import URL for scripts and automation tools: <code>POST /api/inventory/import</code> with the header <code>Authorization: Bearer &lt;INVENTORY_IMPORT_TOKEN&gt;</code> and the file in a <code>file</code> form field. Set the token as a Cloudflare secret (see README).
        </p>
        {note("imports")}
        <div className="admin-actions"><button className="admin-button admin-button--primary" type="submit">Save import settings</button></div>
      </form>

      <section className="admin-card" aria-labelledby="departments-title">
        <h2 id="departments-title">POS departments</h2>
        <p className="admin-muted">How departments in your POS file map to site categories. Departments named like a category (e.g. “Vapes”, “Cigars”) map automatically. Choose “Don’t list online” for things like lottery, fuel or beer.</p>
        {mappings.length === 0 ? (
          <p className="admin-muted">No mappings yet. Unknown departments are shown when you upload or review a file.</p>
        ) : (
          <table className="admin-table">
            <thead><tr><th>Department</th><th>Shown online as</th><th /></tr></thead>
            <tbody>
              {mappings.map((mapping) => (
                <tr key={mapping.department}>
                  <td><b>{mapping.label}</b></td>
                  <td>
                    <select className="admin-select" value={mapping.categoryId ?? "none"} onChange={(event) => saveMapping(mapping.label, event.target.value)}>
                      {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
                      <option value="none">Don’t list online</option>
                    </select>
                  </td>
                  <td><button className="admin-link admin-link--danger" type="button" onClick={() => removeMapping(mapping.label)}>Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="promo-row admin-add-mapping">
          <label className="admin-field">Department<input value={newDepartment.department} onChange={(event) => setNewDepartment({ ...newDepartment, department: event.target.value })} placeholder="LOTTERY" /></label>
          <label className="admin-field">
            Shown online as
            <select className="admin-select" value={newDepartment.categoryId} onChange={(event) => setNewDepartment({ ...newDepartment, categoryId: event.target.value })}>
              {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
              <option value="none">Don’t list online</option>
            </select>
          </label>
        </div>
        <div className="admin-actions">
          <button className="admin-button" type="button" disabled={!newDepartment.department.trim()} onClick={() => { void saveMapping(newDepartment.department.trim(), newDepartment.categoryId); setNewDepartment({ department: "", categoryId: "none" }); }}>
            Add mapping
          </button>
        </div>
        {note("departments")}
        {mappings.some((mapping) => mapping.categoryId && !categoryName.has(mapping.categoryId)) && <p className="admin-muted">Some mappings point to categories that no longer exist.</p>}
      </section>
    </div>
  );
}
