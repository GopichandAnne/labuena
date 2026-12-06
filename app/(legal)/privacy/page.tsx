import type { Metadata } from "next";

export const metadata: Metadata = { title: "Privacy policy | La Buena Smoke & Vape" };

export default function PrivacyPage() {
  return (
    <>
      <h1>Privacy policy</h1>
      <p className="legal-meta">Last updated December 2026. Draft for review by the shop’s attorney.</p>

      <h2>What we collect</h2>
      <ul>
        <li><b>Your order:</b> name, phone number, optional email, the products ordered, and for delivery your address.</li>
        <li><b>Age and ID checks:</b> the date of birth you give at checkout (the site’s entry check doesn’t store it), so staff can compare it with your ID, and at handover the type of ID checked, who checked it and, for deliveries and vape orders, your printed name and signature. We don’t store copies of your ID.</li>
        <li><b>Basic technical data:</b> your IP address and browser information in our hosting provider’s logs, and small cookies that remember your age confirmation and your cart.</li>
      </ul>

      <h2>How we use it</h2>
      <ul>
        <li>To prepare, deliver and hand over your order, and to contact you about it.</li>
        <li>To comply with the law, including age-verification, record-keeping and reporting rules for tobacco and e-cigarette sales. We keep order and age-check records for at least four years, as those rules require.</li>
        <li>We don’t use your information for advertising and we don’t sell or rent personal or sensitive data.</li>
      </ul>

      <h2>Text messages</h2>
      <p>
        If you tick “Text me about this order” at checkout, we send a few texts about that order only (received, ready or out for
        delivery, and cancellation if it happens). No marketing. Message and data rates may apply. Reply STOP to stop texts or HELP
        for help. Your phone number and consent are not shared with third parties for their marketing.
      </p>

      <h2>Email</h2>
      <p>If you give an email address, we send your receipt and, if needed, a cancellation notice. No marketing email without your separate consent.</p>

      <h2>Who processes your data for us</h2>
      <ul>
        <li>Cloudflare (website hosting, database and file storage)</li>
        <li>Twilio (order texts, if you opt in) and Resend (email receipts, if you give an email)</li>
        <li>The US Census Bureau geocoder (to check that a delivery address is within our delivery area)</li>
        <li>Modisoft (our in-store point-of-sale and payments system, when you pay in person)</li>
      </ul>

      <h2>Your choices</h2>
      <p>
        To ask what information we have about you, or to correct or delete it, call <a href="tel:+15125687868">(512) 568-7868</a> or visit
        the shop. Some records must be kept for legal reasons for the periods required by law.
      </p>

      <h2>Security</h2>
      <p>Information is stored with our hosting provider with access limited to shop staff. If a breach affecting your information occurs, we’ll notify you as Texas law requires.</p>
    </>
  );
}
