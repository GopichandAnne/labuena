"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import CartDrawer from "./CartDrawer";
import { LOW_STOCK_THRESHOLD, catalogCategories, type CatalogProduct } from "./catalog-data";
import { changeQuantity } from "./cart";
import { readStoredCart, writeStoredCart, type Cart } from "./cart-storage";
import { imageSrc } from "./image-src";
import ProductPhotos from "./ProductPhotos";
import NotifyMe from "./NotifyMe";
import { NicotineWarning, TexasVapeNotice } from "../NicotineWarning";
import { sortProducts, type ProductSort } from "./product-sort";
import { matchesSearch, searchWords } from "./product-search";

const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const categoryNames = new Map(catalogCategories.map(({ id, name }) => [id, name]));

function stockLabel(stock: number | undefined) {
  if (stock === undefined) return null;
  if (stock <= 0) return "Sold out";
  if (stock <= LOW_STOCK_THRESHOLD) return `Only ${stock} left`;
  return null;
}

type Deal = { id: number; name: string; label: string };

export default function CatalogExplorer({ products, deals = [], alertChannels = [] }: { products: CatalogProduct[]; deals?: Deal[]; alertChannels?: ("sms" | "email")[] }) {
  const [activeCategory, setActiveCategory] = useState("all");
  const [query, setQuery] = useState("");
  const [brand, setBrand] = useState("");
  const [sort, setSort] = useState<ProductSort>("featured");
  const [cart, setCart] = useState<Cart>({});
  const [cartLoaded, setCartLoaded] = useState(false);
  const brands = useMemo(() => [...new Set(products.flatMap(({ brand }) => brand ? [brand] : []))].sort(), [products]);
  const stockById = useMemo(() => new Map(products.map(({ id, stock }) => [id, stock ?? Infinity])), [products]);
  const drawerRef = useRef<HTMLDialogElement>(null);

  // The cart lives in the browser. Load it after hydration (the server can't see it),
  // dropping products that are no longer listed, then save every change.
  useEffect(() => {
    const listed = new Set(products.map((product) => product.id));
    const stored = readStoredCart();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCart(Object.fromEntries(Object.entries(stored).filter(([sku]) => listed.has(sku))));
    setCartLoaded(true);
  }, [products]);
  useEffect(() => {
    if (cartLoaded) writeStoredCart(cart);
  }, [cart, cartLoaded]);
  const itemCount = Object.values(cart).reduce((total, quantity) => total + quantity, 0);
  const updateCart = (id: string, delta: number) => setCart((current) => changeQuantity(current, id, delta, stockById.get(id) ?? 0));
  const selectedCategory = catalogCategories.find((category) => category.id === activeCategory);
  const hasProducts = products.length > 0;
  // Only departments with something listed (all of them before products are loaded).
  const shownCategories = hasProducts ? catalogCategories.filter((category) => products.some((product) => product.categoryId === category.id)) : catalogCategories.filter((category) => category.includes.length > 0);

  const visibleProducts = useMemo(() => {
    const terms = searchWords(query);

    return sortProducts(products.filter((product) => {
      const matchesCategory =
        activeCategory === "all" || (activeCategory === "deals" ? !!product.deals?.length : product.categoryId === activeCategory);
      return matchesCategory && (!brand || product.brand === brand) && matchesSearch(terms, [
        product.name,
        product.brand,
        categoryNames.get(product.categoryId),
        product.description,
        ...(product.tags ?? []),
      ]);
    }), sort);
  }, [activeCategory, brand, products, query, sort]);

  function clearFilters() {
    setQuery("");
    setBrand("");
    setActiveCategory("all");
    setSort("featured");
  }

  return (
    <section className="shop shell" id="browse" aria-labelledby="all-products-title">
      <div className="shop-intro">
        <p className="section-label">La Buena Smoke &amp; Vape · North Austin</p>
        <h1 id="all-products-title">Shop <span>catalog</span></h1>
        <p>{hasProducts ? "Prices and stock come straight from the shop. Order online for pickup or local delivery." : "Products aren’t listed online yet."}</p>
      </div>

      {hasProducts && <div className="shop-options">
        <label>Category <select value={activeCategory} onChange={(event) => setActiveCategory(event.target.value)}>
          <option value="all">All categories</option>
          {products.some((product) => product.deals?.length) && <option value="deals">Deals</option>}
          {shownCategories.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <label>Brand <select value={brand} onChange={(event) => setBrand(event.target.value)}>
          <option value="">All brands</option>
          {brands.map((name) => <option key={name}>{name}</option>)}
        </select></label>
        <label>Sort by <select value={sort} onChange={(event) => setSort(event.target.value as ProductSort)}>
          <option value="featured">Featured</option>
          <option value="price-asc">Price: low to high</option>
          <option value="price-desc">Price: high to low</option>
          <option value="name">Name: A–Z</option>
        </select></label>
        {(query || brand || selectedCategory || sort !== "featured") && <button type="button" onClick={clearFilters}>Reset</button>}
        <button className="cart-trigger" type="button" aria-haspopup="dialog" onClick={() => drawerRef.current?.showModal()}>
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M5 8h14l1 13H4L5 8Z"/><path d="M9 9V6a3 3 0 0 1 6 0v3"/></svg>
          Cart <span aria-live="polite">{itemCount}</span>
        </button>
      </div>}

      {deals.length > 0 && (
        <aside className="shop-deals" aria-label="Current deals">
          <strong>Today’s deals</strong>
          <ul>
            {deals.map((deal) => <li key={deal.id}><b>{deal.label}</b> {deal.name}</li>)}
          </ul>
          {products.some((product) => product.deals?.length) && (
            <button type="button" onClick={() => setActiveCategory("deals")}>See all deals</button>
          )}
        </aside>
      )}

      <div className="shop-categories" role="group" aria-label="Browse by category">
        {shownCategories.map((category) => (
          <button key={category.id} type="button" aria-pressed={activeCategory === category.id}
            onClick={() => setActiveCategory(activeCategory === category.id ? "all" : category.id)}>
            {category.image && <img src={`${basePath}${category.image}`} alt="" />}
            <span>{category.eyebrow}<strong>{category.name}</strong></span>
          </button>
        ))}
      </div>

      <div className="shop-bar">
        <h2>{activeCategory === "deals" ? "Deals" : selectedCategory?.name ?? (hasProducts ? "All products" : "Shop by department")}</h2>
        {hasProducts &&
        <label className="catalog-search">
          <span className="sr-only">Search products</span>
          <span aria-hidden="true">⌕</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search products or brands"
          />
        </label>
        }
        {(selectedCategory || activeCategory === "deals") && <button type="button" onClick={() => setActiveCategory("all")}>View all</button>}
      </div>

      {hasProducts && <div className="sr-only" aria-live="polite">
        <span>{visibleProducts.length} {visibleProducts.length === 1 ? "product" : "products"}</span>
      </div>}

      {visibleProducts.some((product) => product.nicotineWarning) && <NicotineWarning />}

      {visibleProducts.length > 0 ? (
        <div className="catalog-products" aria-live="polite">
          {visibleProducts.map((product) => {
            const category = catalogCategories.find((item) => item.id === product.categoryId);
            const label = stockLabel(product.stock);
            const soldOut = product.stock !== undefined && product.stock <= 0;
            const inCart = cart[product.id] ?? 0;
            const atLimit = product.stock !== undefined && inCart >= product.stock;

            return (
              <article className={`catalog-product${soldOut ? " is-sold-out" : ""}`} key={product.id}>
                {product.nicotineWarning && <NicotineWarning compact />}
                <div className="catalog-product__visual" style={{ backgroundImage: `url("${basePath}/images/catalog/studio.webp")` }}>
                  {product.image ? (
                    <ProductPhotos name={product.name} images={[product.image, ...(product.gallery ?? [])]} src={imageSrc} />
                  ) : (
                    <div className="shop-product-placeholder" aria-hidden="true"><b>LB</b><small>{category?.name}</small></div>
                  )}
                  {label && <em className={soldOut ? "is-sold-out" : "is-low"}>{label}</em>}
                  {product.deals?.length ? <span className="catalog-deal">{product.deals[0]}</span> : null}
                </div>
                <div className="catalog-product__copy">
                  <p>{product.brand ?? category?.name}</p>
                  <h3>{product.name}</h3>
                  {product.description && <span>{product.description}</span>}
                  {product.regulated === "ends" && <TexasVapeNotice />}
                  <div>
                    <small>{category?.name}</small>
                    {product.priceCents == null ? (
                      <strong>Call for price</strong>
                    ) : product.salePriceCents != null ? (
                      <strong><s>{usd.format(product.priceCents / 100)}</s> {usd.format(product.salePriceCents / 100)}</strong>
                    ) : (
                      <strong>{usd.format(product.priceCents / 100)}</strong>
                    )}
                  </div>
                  {soldOut && !product.inStoreOnly ? (
                    <NotifyMe sku={product.id} name={product.name} channels={alertChannels} />
                  ) : (
                  <button
                    className="button button--primary shop-add"
                    type="button"
                    disabled={soldOut || atLimit || product.priceCents == null || product.inStoreOnly}
                    onClick={() => { updateCart(product.id, 1); drawerRef.current?.showModal(); }}
                    aria-label={soldOut ? `${product.name} is sold out` : `Add ${product.name} to cart`}
                  >
                    {soldOut ? "Sold out" : product.inStoreOnly ? "In-store only" : product.priceCents == null ? "Call to order" : atLimit ? "All in your cart" : "Add to cart"}
                  </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      ) : !hasProducts ? (
        <div className="shop-departments">
          {(selectedCategory ? [selectedCategory] : shownCategories).map((category) => (
            <article key={category.id}>
              <h3>{category.name}</h3>
              <ul>{category.includes.map((item) => <li key={item}>{item}</li>)}</ul>
            </article>
          ))}
        </div>
      ) : (
        <div className="catalog-empty catalog-empty--search" aria-live="polite">
          <div>
            <p className="section-label">No matches</p>
            <h3>Try another search or category.</h3>
          </div>
          <button type="button" onClick={clearFilters}>Clear filters</button>
        </div>
      )}
      <CartDrawer drawerRef={drawerRef} products={products} cart={cart} itemCount={itemCount} updateCart={updateCart} />
      {hasProducts && <aside className="shop-visit">
        <div><h2>Want it today?</h2><p>Call to hold an item, or stop by the shop.</p></div>
        <a className="button button--primary" href="tel:+15125687868">Call the shop</a>
        <a className="button button--glass" href={`${basePath}/#visit`}>Plan your visit</a>
      </aside>}
    </section>
  );
}
