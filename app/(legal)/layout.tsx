import Link from "next/link";
import "./legal.css";

/** Terms, privacy and accessibility pages: readable without the age gate. */
export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="legal">
      <header className="legal-header">
        <Link href="/" className="legal-brand"><b>La Buena</b> Smoke &amp; Vape</Link>
        <nav aria-label="Legal pages">
          <Link href="/terms">Terms of sale</Link>
          <Link href="/privacy">Privacy</Link>
          <Link href="/accessibility">Accessibility</Link>
        </nav>
      </header>
      <article className="legal-body">{children}</article>
      <footer className="legal-footer">
        <p>La Buena Smoke &amp; Vape · 10014 N Lamar Blvd, Austin, TX 78753 · <a href="tel:+15125687868">(512) 568-7868</a> · For adults 21+ only.</p>
      </footer>
    </main>
  );
}
