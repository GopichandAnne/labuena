"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { PricedCart } from "../../../backend/orders/cart.ts";
import type { CustomerErrors } from "../../../backend/orders/customer.ts";
import { cartItems, readStoredCart, writeStoredCart, type Cart } from "../catalog/cart-storage";
import { imageSrc } from "../catalog/image-src";
import { goToHostedPayment } from "../hosted-payment";
import { SHOP_ADDRESS } from "../ShopChrome";

type PaymentMethod = "card" | "pickup";
type Quote = { cart: PricedCart; paymentMethods: PaymentMethod[]; smsAvailable: boolean };

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const format = (cents: number) => money.format(cents / 100);

export default function CheckoutForm({ taxPercent }: { taxPercent: number }) {
  const [cart, setCart] = useState<Cart | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | null>(null);
  const [fieldErrors, setFieldErrors] = useState<CustomerErrors>({});
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadQuote = useCallback(async (current: Cart) => {
    setError("");
    if (Object.keys(current).length === 0) return setQuote(null);
    try {
      const response = await fetch("/api/checkout/quote", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ items: cartItems(current) }),
      });
      const body = (await response.json()) as Quote & { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Checkout isn't available right now.");
      setQuote(body);
      setPaymentMethod((method) => (method && body.paymentMethods.includes(method) ? method : body.paymentMethods[0] ?? null));
    } catch (problem) {
      setError((problem as Error).message);
    }
  }, []);

  useEffect(() => {
    const stored = readStoredCart();
    // The cart is in the browser, so it can only be read after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCart(stored);
    void loadQuote(stored);
  }, [loadQuote]);

  function updateCart(next: Cart) {
    setCart(next);
    writeStoredCart(next);
    void loadQuote(next);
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
          expectedTotalCents: quote.cart.totalCents,
          customer: {
            name: form.get("name"),
            phone: form.get("phone"),
            email: form.get("email"),
            notes: form.get("notes"),
            ageConfirmed: form.get("ageConfirmed") === "on",
            smsOptIn: form.get("smsOptIn") === "on",
          },
        }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        fieldErrors?: CustomerErrors;
        cart?: PricedCart;
        orderUrl?: string;
        payment?: { formUrl: string; token: string };
      };
      const updatedCart = body.cart;
      if (response.status === 409 && updatedCart) setQuote((current) => (current ? { ...current, cart: updatedCart } : current));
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

  const { lines, problems, subtotalCents, taxCents, totalCents } = quote.cart;
  const noPayment = quote.paymentMethods.length === 0;

  return (
    <div className="checkout-grid">
      <section className="checkout-summary" aria-labelledby="summary-title">
        <h2 id="summary-title">Your order</h2>
        {problems.length > 0 && (
          <div className="checkout-problems" role="alert">
            <p>Some items changed since you added them:</p>
            <ul>
              {problems.map((problem) => <li key={problem.sku}><b>{problem.name ?? problem.sku}</b>: {problem.message}</li>)}
            </ul>
            <button type="button" className="button button--glass" onClick={acceptChanges}>Update my cart</button>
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
              </div>
              <strong>{format(line.lineTotalCents)}</strong>
            </li>
          ))}
        </ul>
        <dl className="checkout-totals">
          <div><dt>Subtotal</dt><dd>{format(subtotalCents)}</dd></div>
          <div><dt>Sales tax ({taxPercent}%)</dt><dd>{format(taxCents)}</dd></div>
          <div className="checkout-total"><dt>Total</dt><dd>{format(totalCents)}</dd></div>
        </dl>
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
        <h2>Pickup details</h2>
        <p className="checkout-muted">Pick up at {SHOP_ADDRESS}. We’ll call if anything’s wrong with your order.</p>
        <label>
          Name of the person picking up
          <input name="name" autoComplete="name" required maxLength={80} aria-invalid={!!fieldErrors.name} />
          {fieldErrors.name && <small className="checkout-field-error">{fieldErrors.name}</small>}
        </label>
        <label>
          Phone
          <input name="phone" type="tel" autoComplete="tel" required maxLength={30} aria-invalid={!!fieldErrors.phone} />
          {fieldErrors.phone && <small className="checkout-field-error">{fieldErrors.phone}</small>}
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
              <span><b>Pay now by card</b><small>On our payment provider’s secure page. Your order is ready faster.</small></span>
            </label>
          )}
          {quote.paymentMethods.includes("pickup") && (
            <label className="checkout-choice">
              <input type="radio" name="paymentMethod" checked={paymentMethod === "pickup"} onChange={() => setPaymentMethod("pickup")} />
              <span><b>Pay at pickup</b><small>Cash or card in the shop.</small></span>
            </label>
          )}
        </fieldset>

        {quote.smsAvailable && (
          <label className="checkout-sms">
            <input type="checkbox" name="smsOptIn" />
            <span>
              Text me about this order: when it’s received and when it’s ready for pickup.
              <small>Order updates only, no marketing. Msg &amp; data rates may apply. Reply STOP to opt out.</small>
            </span>
          </label>
        )}

        <label className="checkout-age">
          <input type="checkbox" name="ageConfirmed" required aria-invalid={!!fieldErrors.ageConfirmed} />
          <span>I’m 21 or older and will show a valid government-issued photo ID when I pick up. The ID must match the name on the order.</span>
        </label>
        {fieldErrors.ageConfirmed && <small className="checkout-field-error">{fieldErrors.ageConfirmed}</small>}

        {error && <p className="checkout-error" role="alert">{error}</p>}
        <button className="button button--primary checkout-submit" type="submit" disabled={submitting || lines.length === 0 || problems.length > 0 || noPayment || !paymentMethod}>
          {submitting ? "Placing order…" : paymentMethod === "card" ? `Continue to payment · ${format(totalCents)}` : `Place order · ${format(totalCents)}`}
        </button>
        {problems.length > 0 && <small className="checkout-muted">Update your cart above to continue.</small>}
      </form>
    </div>
  );
}
