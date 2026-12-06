import { env } from "cloudflare:workers";
import type { AuthorizeNetConfig } from "../payments/authorize-net.ts";

export type CheckoutConfig = {
  /** Sales tax in basis points: 825 = 8.25% (Austin, TX). */
  taxBps: number;
  payAtPickup: boolean;
  authorizeNet: AuthorizeNetConfig | null;
  /** How long an unpaid card order holds its items. */
  holdMinutes: number;
  merchantName: string;
};

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/**
 * Checkout settings from wrangler.jsonc vars and secrets. Card payments turn
 * on once the Authorize.net API Login ID and Transaction Key secrets are set.
 */
export function checkoutConfig(): CheckoutConfig {
  const vars = env as unknown as Record<string, unknown>;
  const taxBps = Number.parseInt(text(vars.SALES_TAX_BPS) || "825", 10);
  const apiLoginId = text(vars.AUTHNET_API_LOGIN_ID);
  const transactionKey = text(vars.AUTHNET_TRANSACTION_KEY);
  return {
    taxBps: Number.isFinite(taxBps) && taxBps >= 0 && taxBps < 5000 ? taxBps : 825,
    payAtPickup: text(vars.PAY_AT_PICKUP) !== "false",
    authorizeNet:
      apiLoginId && transactionKey
        ? {
            apiLoginId,
            transactionKey,
            signatureKey: text(vars.AUTHNET_SIGNATURE_KEY) || undefined,
            environment: text(vars.AUTHNET_ENVIRONMENT) === "production" ? "production" : "sandbox",
          }
        : null,
    holdMinutes: 30,
    merchantName: "La Buena Smoke & Vape",
  };
}

/** The payment choices checkout can offer, in display order. */
export function paymentMethods(config: CheckoutConfig): ("card" | "pickup")[] {
  return [...(config.authorizeNet ? (["card"] as const) : []), ...(config.payAtPickup ? (["pickup"] as const) : [])];
}
