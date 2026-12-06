import type { Metadata } from "next";

export const metadata: Metadata = { title: "Accessibility | La Buena Smoke & Vape" };

export default function AccessibilityPage() {
  return (
    <>
      <h1>Accessibility</h1>
      <p className="legal-meta">Last updated December 2026.</p>
      <p>
        We want everyone who is 21 or older to be able to shop with us. We aim to meet the Web Content Accessibility Guidelines
        (WCAG) 2.1 level AA: the site works with a keyboard and screen readers, uses text alternatives for images, and keeps
        text readable with sufficient contrast.
      </p>
      <p>
        If something on the site is hard to use, please tell us and we’ll help you place your order another way: call{" "}
        <a href="tel:+15125687868">(512) 568-7868</a> or visit the shop at 10014 N Lamar Blvd, Austin, TX 78753.
      </p>
    </>
  );
}
