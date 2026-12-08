"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { PricedCart } from "../../../backend/orders/cart.ts";
import type { CustomerErrors } from "../../../backend/orders/customer.ts";
import { cartItems, readStoredCart, writeStoredCart, type Cart } from "../catalog/cart-storage";
import { imageSrc } from "../catalog/image-src";
import { goToHostedPayment } from "../hosted-payment";
import { SHOP_ADDRESS } from "../ShopChrome";
import { TexasVapeNotice } from "../NicotineWarning";

type PaymentMethod = "card" | "pickup";
type Fulfillment = "pickup" | "delivery";
type DeliveryInfo = {
  enabled: boolean;
  radiusMiles: number;
  feeCents: number;
  freeOverCents: number | null;
  minimumCents: number;
  note: string;
  categories: string[];
};
type PayOption = { id: "cash" | "card" | "zelle" | "cashapp" | "venmo"; label: string; payTo: string | null };
type Quote = { cart: PricedCart; paymentMethods: PaymentMethod[]; payOptions: PayOption[]; smsAvailable: boolean; delivery: DeliveryInfo; hasVapes: boolean };
type Address = { line1: string; line2: string; city: string; zip: string };
type AddressCheck = { state: "idle" | "checking" | "ok" | "error"; message: string };

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const format = (cents: number) => money.format(cents / 100);

/** Latest date of birth that is 21 today (the server checks again, in Austin time). */
function latestBirthDate() {
  const today = new Date();
  return `${today.getFullYear() - 21}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
}

export default function CheckoutForm({ taxPercent }: { taxPercent: number }) {
  const [cart, setCart] = useState<Cart | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [fulfillment, setFulfillment] = useState<Fulfillment>("pickup");
  const [code, setCode] = useState("");
  const [appliedCodeInput, setAppliedCodeInput] = useState("");
  const [address, setAddress] = useState<Address>({ line1: "", line2: "", city: "Austin", zip: "" });
  const [addressCheck, setAddressCheck] = useState<AddressCheck>({ state: "idle", message: "" });
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | null>(null);
  const [payIn, setPayIn] = useState<PayOption["id"] | null>(null);
  const [fieldErrors, setFieldErrors] = useState<CustomerErrors>({});
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const lastChecked = useRef("");

  const loadQuote = useCallback(async (current: Cart, options: { fulfillment: Fulfillment; code: string }) => {
    setError("");
    if (Object.keys(current).length === 0) return setQuote(null);
    try {
      const response = await fetch("/api/checkout/quote", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ items: cartItems(current), fulfillment: options.fulfillment, code: options.code || null }),
      });
      const body = (await response.json()) as Quote & { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Checkout isn't available right now.");
      setQuote(body);
      setPaymentMethod((method) => (method && body.paymentMethods.includes(method) ? method : body.paymentMethods[0] ?? null));
      setPayIn((current) => (current && body.payOptions.some((option) => option.id === current) ? current : body.payOptions[0]?.id ?? null));
    } catch (problem) {
      setError((problem as Error).message);
    }
  }, []);

  useEffect(() => {
    const stored = readStoredCart();
    // The cart is in the browser, so it can only be read after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCart(stored);
    void loadQuote(stored, { fulfillment: "pickup", code: "" });
  }, [loadQuote]);

  function updateCart(next: Cart) {
    setCart(next);
    writeStoredCart(next);
    void loadQuote(next, { fulfillment, code: appliedCodeInput });
  }

  function chooseFulfillment(next: Fulfillment) {
    setFulfillment(next);
    if (cart) void loadQuote(cart, { fulfillment: next, code: appliedCodeInput });
  }

  function applyCode() {
    setAppliedCodeInput(code.trim());
    if (cart) void loadQuote(cart, { fulfillment, code: code.trim() });
  }

  /** Removes unavailable items and lowers quantities to what's left. */
  function acceptChanges() {
    if (!cart || !quote) return;
    const next = { ...cart };
    for (const problem of quote.cart.problems) {
      if (problem.available) next[problem.sku] = problem.available;
      else delete next[problem.sku];
    }
    updateCart(next);
  }

  async function checkAddress() {
    const key = JSON.stringify(address);
    if (!address.line1 || !/^\d{5}$/.test(address.zip) || key === lastChecked.current) return;
    lastChecked.current = key;
    setAddressCheck({ state: "checking", message: "Checking the address…" });
    const response = await fetch("/api/checkout/delivery-check", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ address: { ...address, state: "TX" } }),
    }).catch(() => null);
    const body = (await response?.json().catch(() => ({}))) as { ok?: boolean; message?: string; distanceMiles?: number; matchedAddress?: string } | undefined;
    if (body?.ok) setAddressCheck({ state: "ok", message: `${body.distanceMiles!.toFixed(1)} miles from the shop. We deliver there.` });
    else setAddressCheck({ state: "error", message: body?.message ?? "We couldn't check that address. Try again." });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!cart || !quote || !paymentMethod) return;
    const form = new FormData(event.currentTarget);
    setSubmitting(true);
    setError("");
    setFieldErrors({});
    try {
      const response = await fetch("/api/orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          items: cartItems(cart),
          paymentMethod,
          payIn: paymentMethod === "pickup" ? payIn : null,
          fulfillment,
          code: appliedCodeInput || null,
          address: fulfillment === "delivery" ? { ...address, state: "TX" } : undefined,
          expectedTotalCents: quote.cart.totalCents,
          customer: {
            name: form.get("name"),
            phone: form.get("phone"),
            email: form.get("email"),
            notes: form.get("notes"),
            birthDate: form.get("birthDate"),
            ageConfirmed: form.get("ageConfirmed") === "on",
            smsOptIn: form.get("smsOptIn") === "on",
          },
        }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        fieldErrors?: CustomerErrors;
        addressErrors?: Record<string, string>;
        cart?: PricedCart;
        orderUrl?: string;
        payment?: { formUrl: string; token: string };
      };
      const updatedCart = body.cart;
      if (response.status === 409 && updatedCart) setQuote((current) => (current ? { ...current, cart: updatedCart } : current));
      if (body.addressErrors) setAddressCheck({ state: "error", message: Object.values(body.addressErrors)[0] });
      if (!response.ok) {
        setFieldErrors(body.fieldErrors ?? {});
        throw new Error(body.error ?? "Your order couldn't be placed. Please try again.");
      }
      // The order exists now, so the cart is done with.
      writeStoredCart({});
      if (body.payment) goToHostedPayment(body.payment);
      else window.location.assign(body.orderUrl ?? "/catalog");
    } catch (problem) {
      setError((problem as Error).message);
      setSubmitting(false);
    }
  }

  if (cart === null) return <p className="checkout-muted">Loading your cart…</p>;
  if (Object.keys(cart).length === 0) {
    return (
      <div className="checkout-empty">
        <h2>Your cart is empty</h2>
        <a className="button button--primary" href="/catalog">Browse the catalog</a>
      </div>
    );
  }
  if (!quote) return error ? <p className="checkout-error" role="alert">{error}</p> : <p className="checkout-muted">Checking prices and stock…</p>;

  const { lines, problems, blockers, subtotalCents, discounts, deliveryFeeCents, taxCents, totalCents } = quote.cart;
  const noPayment = quote.paymentMethods.length === 0;
  const isDelivery = fulfillment === "delivery";
  const deliveryInfo = quote.delivery;
  const dealsBySku = new Map<string, string[]>();
  for (const discount of discounts) for (const sku of discount.skus) dealsBySku.set(sku, [...(dealsBySku.get(sku) ?? []), discount.name]);
  const addressReady = !isDelivery || addressCheck.state === "ok";

  return (
    <div className="checkout-grid">
      <section className="checkout-summary" aria-labelledby="summary-title">
        <h2 id="summary-title">Your order</h2>
        {problems.length > 0 && (
          <div className="checkout-problems" role="alert">
            <p>Some items can’t be ordered as they are:</p>
            <ul>
              {problems.map((problem) => <li key={problem.sku}><b>{problem.name ?? problem.sku}</b>: {problem.message}</li>)}
            </ul>
            <button type="button" className="button button--glass" onClick={acceptChanges}>Remove them from my cart</button>
          </div>
        )}
        <ul className="checkout-lines">
          {lines.map((line) => (
            <li key={line.sku}>
              <div className="cart-photo">{line.image && <img src={imageSrc(line.image)} alt="" />}</div>
              <div>
                {line.brand && <small>{line.brand}</small>}
                <p>{line.name}</p>
                <span>{line.quantity} × {format(line.unitPriceCents)}</span>
                {dealsBySku.get(line.sku)?.map((deal) => <em key={deal} className="checkout-deal">{deal}</em>)}
              </div>
              <strong>{format(line.lineTotalCents)}</strong>
            </li>
          ))}
        </ul>

        <div className="checkout-code">
          <label htmlFor="promo-code" className="sr-only">Promo code</label>
          <input id="promo-code" value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="Promo code" maxLength={20}
            onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); applyCode(); } }} />
          <button type="button" className="button button--glass" onClick={applyCode} disabled={!code.trim()}>Apply</button>
        </div>
        {quote.cart.appliedCode && <p className="checkout-ok">Code {quote.cart.appliedCode} applied.</p>}
        {quote.cart.codeMessage && <p className="checkout-error">{quote.cart.codeMessage}</p>}

        <dl className="checkout-totals">
          <div><dt>Subtotal</dt><dd>{format(subtotalCents)}</dd></div>
          {discounts.map((discount) => (
            <div key={discount.promotionId} className="checkout-discount"><dt>{discount.name}</dt><dd>−{format(discount.amountCents)}</dd></div>
          ))}
          {isDelivery && <div><dt>Delivery</dt><dd>{deliveryFeeCents ? format(deliveryFeeCents) : "Free"}</dd></div>}
          <div><dt>Sales tax ({taxPercent}%)</dt><dd>{format(taxCents)}</dd></div>
          <div className="checkout-total"><dt>Total</dt><dd>{format(totalCents)}</dd></div>
        </dl>
        {blockers.map((blocker) => <p key={blocker} className="checkout-error" role="alert">{blocker}</p>)}
        <a className="checkout-link" href="/catalog">← Keep shopping</a>
      </section>

      <form
        className="checkout-form"
        onSubmit={submit}
        noValidate
        onInput={(event) => {
          // Clear a field's error as soon as it's edited.
          const name = (event.target as HTMLInputElement).name as keyof CustomerErrors;
          if (fieldErrors[name]) setFieldErrors((current) => ({ ...current, [name]: undefined }));
        }}
      >
        <fieldset>
          <legend>How do you want it?</legend>
          <label className="checkout-choice">
            <input type="radio" name="fulfillment" checked={!isDelivery} onChange={() => chooseFulfillment("pickup")} />
            <span><b>Pickup</b><small>At {SHOP_ADDRESS}.</small></span>
          </label>
          {deliveryInfo.enabled && (
            <label className="checkout-choice">
              <input type="radio" name="fulfillment" checked={isDelivery} onChange={() => chooseFulfillment("delivery")} />
              <span>
                <b>Delivery</b>
                <small>
                  Within {deliveryInfo.radiusMiles} miles of the shop · {deliveryInfo.feeCents ? format(deliveryInfo.feeCents) : "free"}
                  {deliveryInfo.freeOverCents && deliveryInfo.feeCents ? `, free over ${format(deliveryInfo.freeOverCents)}` : ""}
                  {deliveryInfo.minimumCents ? ` · ${format(deliveryInfo.minimumCents)} minimum` : ""}.
                  {" "}Delivered: {deliveryInfo.categories.join(", ") || "none"}; everything else is pickup only.
                  {deliveryInfo.note && <> {deliveryInfo.note}</>}
                </small>
              </span>
            </label>
          )}
        </fieldset>

        {isDelivery && (
          <fieldset className="checkout-address" onBlur={() => void checkAddress()}>
            <legend>Delivery address</legend>
            <label>
              Street address
              <input name="line1" autoComplete="address-line1" value={address.line1} onChange={(event) => setAddress({ ...address, line1: event.target.value })} aria-invalid={addressCheck.state === "error"} />
            </label>
            <label>
              Apt, suite, gate code <span className="checkout-optional">optional</span>
              <input name="line2" autoComplete="address-line2" value={address.line2} onChange={(event) => setAddress({ ...address, line2: event.target.value })} />
            </label>
            <div className="checkout-address-row">
              <label>
                City
                <input name="city" autoComplete="address-level2" value={address.city} onChange={(event) => setAddress({ ...address, city: event.target.value })} />
              </label>
              <label>
                ZIP
                <input name="zip" inputMode="numeric" autoComplete="postal-code" maxLength={5} value={address.zip} onChange={(event) => setAddress({ ...address, zip: event.target.value.replace(/\D/g, "") })} />
              </label>
            </div>
            {addressCheck.state !== "idle" && (
              <p className={addressCheck.state === "ok" ? "checkout-ok" : addressCheck.state === "error" ? "checkout-error" : "checkout-muted"} role="status">
                {addressCheck.message}
              </p>
            )}
          </fieldset>
        )}

        <h2>Your details</h2>
        <label>
          {isDelivery ? "Name of the person receiving the order" : "Name of the person picking up"}
          <input name="name" autoComplete="name" required maxLength={80} aria-invalid={!!fieldErrors.name} />
          {fieldErrors.name && <small className="checkout-field-error">{fieldErrors.name}</small>}
        </label>
        <label>
          Phone
          <input name="phone" type="tel" autoComplete="tel" required maxLength={30} aria-invalid={!!fieldErrors.phone} />
          {fieldErrors.phone && <small className="checkout-field-error">{fieldErrors.phone}</small>}
        </label>
        <label>
          Date of birth <span className="checkout-optional">must match your photo ID</span>
          <input name="birthDate" type="date" autoComplete="bday" required max={latestBirthDate()} aria-invalid={!!fieldErrors.birthDate} />
          {fieldErrors.birthDate && <small className="checkout-field-error">{fieldErrors.birthDate}</small>}
        </label>
        <label>
          Email <span className="checkout-optional">optional, we’ll email your receipt</span>
          <input name="email" type="email" autoComplete="email" maxLength={120} aria-invalid={!!fieldErrors.email} />
          {fieldErrors.email && <small className="checkout-field-error">{fieldErrors.email}</small>}
        </label>
        <label>
          Notes <span className="checkout-optional">optional</span>
          <textarea name="notes" rows={2} maxLength={500} />
        </label>

        <fieldset>
          <legend>Payment</legend>
          {noPayment && <p className="checkout-error">Online ordering is paused. Please call the shop.</p>}
          {quote.paymentMethods.includes("card") && (
            <label className="checkout-choice">
              <input type="radio" name="paymentMethod" checked={paymentMethod === "card"} onChange={() => setPaymentMethod("card")} />
              <span><b>Pay now by card</b><small>On our payment provider’s secure page.</small></span>
            </label>
          )}
          {quote.paymentMethods.includes("pickup") && (
            <label className="checkout-choice">
              <input type="radio" name="paymentMethod" checked={paymentMethod === "pickup"} onChange={() => setPaymentMethod("pickup")} />
              <span>
                <b>{isDelivery ? "Pay on delivery" : "Pay at pickup"}</b>
                <small>{isDelivery ? "Pay when we hand it to you." : "Pay when you pick it up in the shop."}</small>
              </span>
            </label>
          )}
          {paymentMethod === "pickup" && quote.payOptions.length > 0 && (
            <div className="checkout-payin" role="radiogroup" aria-label="How you'll pay">
              {quote.payOptions.map((option) => (
                <label key={option.id} className={`checkout-payin__option${payIn === option.id ? " is-selected" : ""}`}>
                  <input type="radio" name="payIn" value={option.id} checked={payIn === option.id} onChange={() => setPayIn(option.id)} />
                  <span>{option.label}{option.payTo && <small>to {option.payTo}</small>}</span>
                </label>
              ))}
              {(() => {
                const chosen = quote.payOptions.find((option) => option.id === payIn);
                if (!chosen?.payTo) return null;
                return (
                  <p className="checkout-muted">
                    Send {format(totalCents)} by {chosen.label} to <b>{chosen.payTo}</b> {isDelivery ? "when the driver arrives" : "at the counter"}, with your order number in the note. We hand over the order once it shows up in our account.
                  </p>
                );
              })()}
            </div>
          )}
        </fieldset>

        {quote.smsAvailable && (
          <label className="checkout-sms">
            <input type="checkbox" name="smsOptIn" />
            <span>
              Text me about this order: when it’s received and when it’s {isDelivery ? "on the way" : "ready for pickup"}.
              <small>Order updates only, no marketing. Msg &amp; data rates may apply. Reply STOP to opt out.</small>
            </span>
          </label>
        )}

        {quote.hasVapes && <TexasVapeNotice />}

        <label className="checkout-age">
          <input type="checkbox" name="ageConfirmed" required aria-invalid={!!fieldErrors.ageConfirmed} />
          <span>
            I’m 21 or older and will show a valid government-issued photo ID {isDelivery ? "to the driver at delivery. The order is only handed to the person named on it" : "when I pick up. The ID must match the name on the order"}.
          </span>
        </label>
        {fieldErrors.ageConfirmed && <small className="checkout-field-error">{fieldErrors.ageConfirmed}</small>}

        {error && <p className="checkout-error" role="alert">{error}</p>}
        <button
          className="button button--primary checkout-submit"
          type="submit"
          disabled={submitting || lines.length === 0 || problems.length > 0 || blockers.length > 0 || noPayment || !paymentMethod || !addressReady}
        >
          {submitting ? "Placing order…" : paymentMethod === "card" ? `Continue to payment · ${format(totalCents)}` : `Place order · ${format(totalCents)}`}
        </button>
        {isDelivery && !addressReady && <small className="checkout-muted">Enter a delivery address within {deliveryInfo.radiusMiles} miles to continue.</small>}
        {problems.length > 0 && <small className="checkout-muted">Update your cart above to continue.</small>}
      </form>
    </div>
  );
}
