import type { Metadata } from "next";
import { getStorefrontProducts } from "../../../backend/catalog/products.ts";
import { ShopFooter, ShopHeader } from "../ShopChrome";
import CatalogExplorer from "./CatalogExplorer";
import "./storefront.css";

export const metadata: Metadata = {
  title: "Catalog | # Smoke Shop North Austin",
  description:
    "Explore vapes, premium cigars, glass, hookah, and daily essentials at # Smoke Shop on North Lamar.",
};

// Render on every request so price and stock changes from the admin show immediately.
export const dynamic = "force-dynamic";

export default async function CatalogPage() {
  const products = await getStorefrontProducts();

  return (
    <main className="catalog-page storefront">
      <ShopHeader />

      <CatalogExplorer products={products} />

      <ShopFooter />
    </main>
  );
}
