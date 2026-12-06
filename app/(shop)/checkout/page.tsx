import type { Metadata } from "next";
import { checkoutConfig } from "../../../backend/orders/config.ts";
import { ShopFooter, ShopHeader } from "../ShopChrome";
import CheckoutForm from "./CheckoutForm";
import "../catalog/storefront.css";
import "./checkout.css";

export const metadata: Metadata = { title: "Checkout | La Buena Smoke & Vape", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default function CheckoutPage() {
  const { taxBps } = checkoutConfig();
  return (
    <main className="catalog-page storefront">
      <ShopHeader />
      <section className="checkout shell" aria-labelledby="checkout-title">
        <p className="section-label">Order online · Pickup or delivery</p>
        <h1 id="checkout-title">Checkout</h1>
        <CheckoutForm taxPercent={taxBps / 100} />
      </section>
      <ShopFooter />
    </main>
  );
}
