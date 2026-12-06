import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDb } from "../../../../backend/db/index.ts";
import { checkoutConfig } from "../../../../backend/orders/config.ts";
import { publicOrder } from "../../../../backend/orders/public.ts";
import { getOrderByToken } from "../../../../backend/orders/store.ts";
import { confirmPayment } from "../../../../backend/payments/service.ts";
import { ShopFooter, ShopHeader } from "../../ShopChrome";
import OrderStatus from "./OrderStatus";
import "../../catalog/storefront.css";
import "../../checkout/checkout.css";
import "./order.css";

export const metadata: Metadata = { title: "Your order | La Buena Smoke & Vape", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function OrderPage({ params, searchParams }: Props) {
  const [{ token }, { payment }] = await Promise.all([params, searchParams]);
  const db = getDb();
  const config = checkoutConfig();
  let order = await getOrderByToken(db, token);
  if (!order) notFound();
  if (order.status === "pending_payment" && (await confirmPayment(db, config, order).catch(() => false))) {
    order = (await getOrderByToken(db, token))!;
  }

  return (
    <main className="catalog-page storefront">
      <ShopHeader />
      <section className="checkout shell order-page" aria-labelledby="order-title">
        <OrderStatus
          token={token}
          initialOrder={publicOrder(order)}
          returnedFrom={payment === "done" || payment === "cancelled" ? payment : null}
          cardPaymentsEnabled={config.authorizeNet !== null}
        />
      </section>
      <ShopFooter />
    </main>
  );
}
