const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export const SHOP_ADDRESS = "10014 N Lamar Blvd, Austin, TX 78753";
export const SHOP_PHONE = "(512) 568-7868";
export const SHOP_PHONE_HREF = "tel:+15125687868";

/** The header used on catalog, checkout and order pages. */
export function ShopHeader() {
  return (
    <>
      <div className="age-note">21+ • Please enjoy responsibly</div>
      <header className="catalog-nav shell">
        <a href={`${basePath}/`} className="catalog-nav__brand" aria-label="La Buena Smoke & Vape home">
          <img src={`${basePath}/man-logo-mark.svg`} alt="" />
          <span><b>La Buena</b> Smoke &amp; Vape</span>
        </a>
        <nav aria-label="Shop navigation">
          <a href={`${basePath}/`}>Home</a>
          <a href={`${basePath}/catalog`}>Catalog</a>
          <a href={`${basePath}/#visit`}>Visit</a>
          <a className="nav__call" href={SHOP_PHONE_HREF}>Call us</a>
        </nav>
      </header>
    </>
  );
}

export function ShopFooter() {
  return (
    <footer className="footer shell catalog-footer">
      <div className="footer__brand">
        <img src={`${basePath}/man-logo-mark.svg`} alt="" />
        <span className="logo"><span className="logo__mark">#</span><span className="logo__type">SMOKE SHOP</span></span>
      </div>
      <p>{SHOP_ADDRESS}</p>
      <p>For adults 21+ only.</p>
      <nav className="footer-legal" aria-label="Legal">
        <a href="/terms">Terms of sale</a>
        <a href="/privacy">Privacy</a>
        <a href="/accessibility">Accessibility</a>
      </nav>
    </footer>
  );
}
