"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import type { PromotionRow, PromotionType } from "../../../backend/db/schema.ts";
import { describePromotion, isLive } from "../../../backend/promotions/engine.ts";
import type { PromotionErrors } from "../../../backend/promotions/store.ts";

type Category = { id: string; name: string };
type Product = { sku: string; name: string; brand: string | null; status: string };

const TYPES: { type: PromotionType; label: string; hint: string }[] = [
  { type: "percent_off", label: "Percent off", hint: "e.g. 20% off all Geek Bar" },
  { type: "amount_off", label: "Dollars off each", hint: "e.g. $5 off each hookah" },
  { type: "sale_price", label: "Sale price", hint: "e.g. this item for $19.99" },
  { type: "bundle", label: "Multi-buy (N for $X)", hint: "e.g. any 2 disposables for $40" },
  { type: "buy_get", label: "Buy X, get Y", hint: "e.g. buy 2 cigars, get 1 free" },
  { type: "order_off", label: "Off the whole order", hint: "e.g. $10 off orders over $50" },
];

type FormState = {
  id: number | null;
  name: string;
  type: PromotionType;
  percent: string;
  amount: string;
  quantity: string;
  getQuantity: string;
  appliesTo: "all" | "categories" | "brands" | "products";
  targets: string[];
  code: string;
  minSubtotal: string;
  startsAt: string;
  endsAt: string;
  active: boolean;
};

const blank: FormState = {
  id: null, name: "", type: "percent_off", percent: "", amount: "", quantity: "", getQuantity: "1",
  appliesTo: "all", targets: [], code: "", minSubtotal: "", startsAt: "", endsAt: "", active: true,
};

/** "2026-12-05 18:00:00" (UTC) <-> the browser's local "2026-12-05T12:00" for datetime-local inputs. */
const toLocalInput = (value: string | null) => {
  if (!value) return "";
  const date = new Date(`${value.replace(" ", "T")}Z`);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const fromLocalInput = (value: string) => (value ? new Date(value).toISOString() : "");
const dollars = (cents: number | null) => (cents == null ? "" : (cents / 100).toFixed(2));

function formFrom(promotion: PromotionRow): FormState {
  return {
    id: promotion.id,
    name: promotion.name,
    type: promotion.type,
    percent: promotion.percent?.toString() ?? "",
    amount: dollars(promotion.amountCents),
    quantity: promotion.quantity?.toString() ?? "",
    getQuantity: promotion.getQuantity?.toString() ?? "1",
    appliesTo: promotion.appliesTo,
    targets: promotion.targets,
    code: promotion.code ?? "",
    minSubtotal: dollars(promotion.minSubtotalCents),
    startsAt: toLocalInput(promotion.startsAt),
    endsAt: toLocalInput(promotion.endsAt),
    active: promotion.active,
  };
}

function status(promotion: PromotionRow): { label: string; tone: string } {
  if (!promotion.active) return { label: "Paused", tone: "off" };
  if (isLive(promotion)) return { label: "Live", tone: "live" };
  const now = new Date().toISOString().slice(0, 19).replace("T", " ");
  if (promotion.startsAt && promotion.startsAt > now) return { label: "Scheduled", tone: "scheduled" };
  return { label: "Ended", tone: "off" };
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, headers: { "content-type": "application/json", ...init?.headers } });
  if (response.status === 401) {
    window.location.assign("/admin/login");
    throw new Error("Your session has ended.");
  }
  if (response.status === 204) return undefined as T;
  const body = (await response.json().catch(() => ({}))) as T & { error?: string; fieldErrors?: PromotionErrors };
  if (!response.ok) throw Object.assign(new Error(body.error ?? `The server answered ${response.status}.`), { fieldErrors: body.fieldErrors });
  return body;
}

export default function PromotionsAdmin({ categories }: { categories: Category[] }) {
  const [promotions, setPromotions] = useState<PromotionRow[] | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [form, setForm] = useState<FormState | null>(null);
  const [errors, setErrors] = useState<PromotionErrors>({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [productQuery, setProductQuery] = useState("");

  const refresh = useCallback(async () => {
    const [{ promotions: list }, inventory] = await Promise.all([
      api<{ promotions: PromotionRow[] }>("/api/admin/promotions"),
      api<{ products: Product[] }>("/api/admin/inventory"),
    ]);
    setPromotions(list);
    setProducts(inventory.products);
  }, []);

  useEffect(() => {
    // Load once on mount; state is only set after the requests finish.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh().catch((error) => setMessage((error as Error).message));
  }, [refresh]);

  const brands = useMemo(() => [...new Set(products.flatMap((product) => (product.brand ? [product.brand] : [])))].sort(), [products]);
  const categoryName = new Map(categories.map((category) => [category.id, category.name]));
  const productName = new Map(products.map((product) => [product.sku, product.name]));

  function edit(promotion: PromotionRow) {
    setErrors({});
    setMessage("");
    setForm(formFrom(promotion));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function payload(state: FormState) {
    return {
      ...state,
      startsAt: fromLocalInput(state.startsAt),
      endsAt: fromLocalInput(state.endsAt),
    };
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!form) return;
    setBusy(true);
    setErrors({});
    try {
      await api(form.id ? `/api/admin/promotions/${form.id}` : "/api/admin/promotions", {
        method: form.id ? "PUT" : "POST",
        body: JSON.stringify(payload(form)),
      });
      setMessage(form.id ? "Promotion updated." : "Promotion created. It shows in the catalog and applies at checkout while it's live.");
      setForm(null);
      await refresh();
    } catch (error) {
      setErrors((error as { fieldErrors?: PromotionErrors }).fieldErrors ?? { form: (error as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function toggle(promotion: PromotionRow) {
    await api(`/api/admin/promotions/${promotion.id}`, {
      method: "PUT",
      body: JSON.stringify(payload({ ...formFrom(promotion), active: !promotion.active })),
    }).catch((error) => setMessage((error as Error).message));
    await refresh();
  }

  async function remove(promotion: PromotionRow) {
    if (!window.confirm(`Delete “${promotion.name}”? Past orders keep the discount they got.`)) return;
    await api(`/api/admin/promotions/${promotion.id}`, { method: "DELETE" }).catch((error) => setMessage((error as Error).message));
    await refresh();
  }

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((current) => (current ? { ...current, [key]: value } : current));
  const toggleTarget = (target: string) =>
    setForm((current) => current && { ...current, targets: current.targets.includes(target) ? current.targets.filter((item) => item !== target) : [...current.targets, target] });

  const preview = form
    ? describePromotion({
        type: form.type,
        percent: Number(form.percent) || null,
        amountCents: form.amount ? Math.round(Number(form.amount) * 100) : null,
        quantity: Number(form.quantity) || null,
        getQuantity: Number(form.getQuantity) || null,
        minSubtotalCents: form.minSubtotal ? Math.round(Number(form.minSubtotal) * 100) : null,
      })
    : "";

  const matchingProducts = productQuery.trim()
    ? products.filter((product) => `${product.sku} ${product.name} ${product.brand ?? ""}`.toLowerCase().includes(productQuery.toLowerCase())).slice(0, 30)
    : [];
  const fieldError = (key: keyof PromotionErrors) => errors[key] && <small className="promo-error">{errors[key]}</small>;

  return (
    <div className="admin-body">
      {message && <p className="admin-alert admin-alert--success" role="status">{message}</p>}

      {form ? (
        <form className="admin-card promo-form" onSubmit={save} noValidate>
          <h2>{form.id ? "Edit promotion" : "New promotion"}</h2>
          <label className="admin-field">
            Name customers see
            <input value={form.name} onChange={(event) => set("name", event.target.value)} placeholder="Holiday sale" maxLength={60} />
            {fieldError("name")}
          </label>

          <fieldset className="promo-types">
            <legend>Kind of deal</legend>
            {TYPES.map((option) => (
              <label key={option.type} className={form.type === option.type ? "is-selected" : ""}>
                <input type="radio" name="type" checked={form.type === option.type} onChange={() => set("type", option.type)} />
                <b>{option.label}</b>
                <small>{option.hint}</small>
              </label>
            ))}
          </fieldset>

          <div className="promo-row">
            {(form.type === "percent_off" || form.type === "buy_get" || form.type === "order_off") && (
              <label className="admin-field">
                {form.type === "buy_get" ? "Discount on the extra items (100 = free)" : form.type === "order_off" ? "Percent off (or leave blank and use dollars)" : "Percent off"}
                <input inputMode="numeric" value={form.percent} onChange={(event) => set("percent", event.target.value)} placeholder={form.type === "buy_get" ? "100" : "20"} />
                {fieldError("percent")}
              </label>
            )}
            {(form.type === "amount_off" || form.type === "sale_price" || form.type === "bundle" || (form.type === "order_off" && !form.percent)) && (
              <label className="admin-field">
                {form.type === "sale_price" ? "Sale price ($)" : form.type === "bundle" ? "Bundle price ($)" : "Dollars off ($)"}
                <input inputMode="decimal" value={form.amount} onChange={(event) => set("amount", event.target.value)} placeholder="10.00" />
                {fieldError("amountCents")}
              </label>
            )}
            {(form.type === "bundle" || form.type === "buy_get") && (
              <label className="admin-field">
                {form.type === "bundle" ? "Items in the bundle" : "Customer buys"}
                <input inputMode="numeric" value={form.quantity} onChange={(event) => set("quantity", event.target.value)} placeholder="2" />
                {fieldError("quantity")}
              </label>
            )}
            {form.type === "buy_get" && (
              <label className="admin-field">
                Gets discounted
                <input inputMode="numeric" value={form.getQuantity} onChange={(event) => set("getQuantity", event.target.value)} placeholder="1" />
                {fieldError("getQuantity")}
              </label>
            )}
          </div>

          {form.type !== "order_off" && (
            <fieldset className="promo-targets">
              <legend>Applies to</legend>
              <div className="promo-segments">
                {(["all", "categories", "brands", "products"] as const).map((option) => (
                  <label key={option} className={form.appliesTo === option ? "is-selected" : ""}>
                    <input type="radio" name="appliesTo" checked={form.appliesTo === option} onChange={() => setForm({ ...form, appliesTo: option, targets: [] })} />
                    {{ all: "Everything", categories: "Categories", brands: "Brands", products: "Specific products" }[option]}
                  </label>
                ))}
              </div>
              {form.appliesTo === "categories" && (
                <div className="promo-chips">
                  {categories.map((category) => (
                    <label key={category.id}><input type="checkbox" checked={form.targets.includes(category.id)} onChange={() => toggleTarget(category.id)} /> {category.name}</label>
                  ))}
                </div>
              )}
              {form.appliesTo === "brands" && (
                <div className="promo-chips">
                  {brands.map((brand) => (
                    <label key={brand}><input type="checkbox" checked={form.targets.includes(brand)} onChange={() => toggleTarget(brand)} /> {brand}</label>
                  ))}
                </div>
              )}
              {form.appliesTo === "products" && (
                <div>
                  <input className="promo-search" type="search" placeholder="Search products by name or SKU" value={productQuery} onChange={(event) => setProductQuery(event.target.value)} />
                  <ul className="promo-results">
                    {matchingProducts.map((product) => (
                      <li key={product.sku}>
                        <label><input type="checkbox" checked={form.targets.includes(product.sku)} onChange={() => toggleTarget(product.sku)} /> {product.name} <code>{product.sku}</code></label>
                      </li>
                    ))}
                  </ul>
                  {form.targets.length > 0 && (
                    <p className="admin-muted">Selected: {form.targets.map((sku) => productName.get(sku) ?? sku).join(" · ")}</p>
                  )}
                </div>
              )}
              {fieldError("targets")}
            </fieldset>
          )}

          <div className="promo-row">
            <label className="admin-field">
              Minimum order ($, optional)
              <input inputMode="decimal" value={form.minSubtotal} onChange={(event) => set("minSubtotal", event.target.value)} placeholder="50.00" />
              {fieldError("minSubtotalCents")}
            </label>
            <label className="admin-field">
              Promo code (optional)
              <input value={form.code} onChange={(event) => set("code", event.target.value.toUpperCase())} placeholder="Leave blank to apply automatically" maxLength={20} />
              {fieldError("code")}
            </label>
          </div>
          <div className="promo-row">
            <label className="admin-field">
              Starts (optional)
              <input type="datetime-local" value={form.startsAt} onChange={(event) => set("startsAt", event.target.value)} />
              {fieldError("startsAt")}
            </label>
            <label className="admin-field">
              Ends (optional)
              <input type="datetime-local" value={form.endsAt} onChange={(event) => set("endsAt", event.target.value)} />
              {fieldError("endsAt")}
            </label>
          </div>
          <label className="admin-check">
            <input type="checkbox" checked={form.active} onChange={(event) => set("active", event.target.checked)} />
            <span>Active</span>
          </label>

          <p className="promo-preview">Customers will see: <b>{preview}</b>{form.code && <> · with code <code>{form.code}</code></>}</p>
          {errors.form && <p className="admin-alert admin-alert--error">{errors.form}</p>}
          <div className="admin-actions">
            <button className="admin-button admin-button--primary" type="submit" disabled={busy}>{busy ? "Saving…" : form.id ? "Save changes" : "Create promotion"}</button>
            <button className="admin-button admin-button--quiet" type="button" onClick={() => setForm(null)}>Cancel</button>
          </div>
        </form>
      ) : (
        <div className="admin-actions">
          <button className="admin-button admin-button--primary" type="button" onClick={() => { setMessage(""); setErrors({}); setForm({ ...blank }); }}>New promotion</button>
        </div>
      )}

      <section className="admin-card" aria-labelledby="promo-list-title">
        <h2 id="promo-list-title">Promotions</h2>
        <p className="admin-muted">Live deals show on the catalog and apply automatically at checkout (or when the customer enters the code). Each item gets the single best deal; one whole-order deal can apply on top.</p>
        {!promotions ? (
          <p className="admin-muted">Loading…</p>
        ) : promotions.length === 0 ? (
          <p className="admin-muted">No promotions yet.</p>
        ) : (
          <ul className="promo-list">
            {promotions.map((promotion) => {
              const state = status(promotion);
              const appliesTo =
                promotion.type === "order_off" || promotion.appliesTo === "all" ? "Everything" :
                promotion.appliesTo === "categories" ? promotion.targets.map((id) => categoryName.get(id) ?? id).join(", ") :
                promotion.appliesTo === "products" ? promotion.targets.map((sku) => productName.get(sku) ?? sku).join(", ") :
                promotion.targets.join(", ");
              return (
                <li key={promotion.id}>
                  <div>
                    <span className={`promo-status is-${state.tone}`}>{state.label}</span>
                    <b>{promotion.name}</b> · {describePromotion(promotion)}
                    {promotion.code && <> · code <code>{promotion.code}</code></>}
                    <small>
                      {appliesTo}
                      {promotion.startsAt && ` · from ${new Date(`${promotion.startsAt.replace(" ", "T")}Z`).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`}
                      {promotion.endsAt && ` · until ${new Date(`${promotion.endsAt.replace(" ", "T")}Z`).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`}
                    </small>
                  </div>
                  <div className="admin-actions">
                    <button className="admin-button" type="button" onClick={() => edit(promotion)}>Edit</button>
                    <button className="admin-button" type="button" onClick={() => toggle(promotion)}>{promotion.active ? "Pause" : "Resume"}</button>
                    <button className="admin-button admin-button--quiet" type="button" onClick={() => remove(promotion)}>Delete</button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
