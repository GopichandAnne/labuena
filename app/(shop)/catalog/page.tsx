import type { Metadata } from "next";
import { getStorefrontProducts } from "../../../backend/catalog/products.ts";
import { getDb } from "../../../backend/db/index.ts";
import { publicDeals, withDeals } from "../../../backend/promotions/catalog.ts";
import { livePromotions } from "../../../backend/promotions/store.ts";
import { stockAlertChannels } from "../../../backend/stock-alerts/service.ts";
import { ShopFooter, ShopHeader } from "../ShopChrome";
import CatalogExplorer from "./CatalogExplorer";
import "./storefront.css";

export const metadata: Metadata = {
  title: "Catalog | La Buena Smoke & Vape North Austin",
  description:
    "Shop premium cigars, cigarillos and wraps, hookah and shisha, kratom, papers and glass at La Buena Smoke & Vape on North Lamar. Pickup or local delivery, 21+.",
};

// Render on every request so price and stock changes from the admin show immediately.
export const dynamic = "force-dynamic";

export default async function CatalogPage() {
  const [products, promotions] = await Promise.all([getStorefrontProducts(), livePromotions(getDb()).catch(() => [])]);

  return (
    <main className="catalog-page storefront">
      <ShopHeader />

      <CatalogExplorer products={withDeals(products, promotions)} deals={publicDeals(promotions)} alertChannels={stockAlertChannels()} />

      <ShopFooter />
    </main>
  );
}
