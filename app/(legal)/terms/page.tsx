import type { Metadata } from "next";
import { TEXAS_ECIG_NOTICE } from "../../../backend/compliance/rules.ts";

export const metadata: Metadata = { title: "Terms of sale | La Buena Smoke & Vape" };

export default function TermsPage() {
  return (
    <>
      <h1>Terms of sale</h1>
      <p className="legal-meta">Last updated December 2026. Draft for review by the shop’s attorney.</p>

      <h2>Adults 21 and over only</h2>
      <p>
        Our website and products are for adults 21 or older. By ordering you confirm you are 21 or older. We check a valid,
        unexpired government-issued photo ID (driver’s license, state ID, passport or military ID) for every order, at pickup or
        at delivery. The name on the ID must match the name on the order. If ID can’t be verified, we won’t hand over the order and
        it will be cancelled.
      </p>
      <p>{TEXAS_ECIG_NOTICE}</p>

      <h2>Ordering and payment</h2>
      <ul>
        <li>Prices are in US dollars. Texas sales tax is added at checkout, including on delivery fees.</li>
        <li>You pay in person when you pick up or when your order is delivered, by card or cash. We don’t take card details on this website.</li>
        <li>Placing an order reserves the items. We may cancel an order, for example if an item turns out to be unavailable or the price was listed in error; we’ll contact you if so.</li>
        <li>Some products are available in the shop only and can’t be ordered online.</li>
      </ul>

      <h2>Pickup</h2>
      <p>Pick up at 10014 N Lamar Blvd, Austin, TX 78753. We hold ready orders for 3 days, then may cancel them and return the items to stock.</p>

      <h2>Local delivery</h2>
      <ul>
        <li>We deliver only to addresses in Texas within the delivery radius shown at checkout, measured in a straight line from the shop.</li>
        <li>Delivery fees, minimums and the products that can be delivered are shown at checkout.</li>
        <li>An adult 21 or older named on the order must be present, show valid photo ID and sign. We never leave orders unattended.</li>
        <li>If no one is available or ID can’t be verified, the order returns to the shop and is cancelled; any delivery fee may not be refunded.</li>
      </ul>

      <h2>Promotions</h2>
      <p>
        Deals and promo codes apply as shown at checkout, while they last, and can’t be combined on the same item unless stated.
        We don’t give away free tobacco or vape products, and promo codes don’t apply to delivered tobacco or vape products.
      </p>

      <h2>Returns</h2>
      <p>For health and safety reasons, opened consumable products can’t be returned. Defective hardware may be exchanged in the shop with proof of purchase, subject to the manufacturer’s warranty.</p>

      <h2>Product information</h2>
      <p>Products are intended for legal use by adults. Glass and accessories are sold for tobacco use only. We make no health claims about any product.</p>

      <h2>Contact</h2>
      <p>Questions about an order? Call <a href="tel:+15125687868">(512) 568-7868</a> or visit the shop with your order number.</p>
    </>
  );
}
