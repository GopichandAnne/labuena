/**
 * Authorize.net client for Accept Hosted: the customer types their card on
 * Authorize.net's own hosted payment page, so card data never touches this
 * site (PCI SAQ A). This module only talks to the JSON API.
 *
 * Note: Authorize.net's JSON API is a mapping of its XML schema, so the ORDER
 * of keys in each request object matters. Keep the object literals below in
 * the documented order.
 */

export type AuthorizeNetEnvironment = "sandbox" | "production";

export type AuthorizeNetConfig = {
  apiLoginId: string;
  transactionKey: string;
  /** For verifying webhook signatures. Optional: without it, payments are confirmed by polling. */
  signatureKey?: string;
  environment: AuthorizeNetEnvironment;
};

const ENDPOINTS = {
  sandbox: { api: "https://apitest.authorize.net/xml/v1/request.api", hostedForm: "https://test.authorize.net/payment/payment" },
  production: { api: "https://api2.authorize.net/xml/v1/request.api", hostedForm: "https://accept.authorize.net/payment/payment" },
} as const;

/** Transaction statuses that mean the money was captured. */
const CAPTURED_STATUSES = new Set(["capturedPendingSettlement", "settledSuccessfully"]);

export class AuthorizeNetError extends Error {
  readonly code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

export type HostedPaymentRequest = {
  invoiceNumber: string;
  description: string;
  amountCents: number;
  taxCents: number;
  lineItems: { itemId: string; name: string; quantity: number; unitPriceCents: number }[];
  customer: { name: string; email: string | null };
  returnUrl: string;
  cancelUrl: string;
  merchantName: string;
};

export type TransactionSummary = {
  transId: string;
  invoiceNumber: string | null;
  status: string;
  /** True when the transaction was approved and captured. */
  captured: boolean;
  amountCents: number;
};

const money = (cents: number) => (cents / 100).toFixed(2);
const toCents = (amount: unknown) => Math.round(Number(amount) * 100);
/** Authorize.net limits many text fields to 31 characters. */
const short = (value: string, max = 31) => (value.length > max ? `${value.slice(0, max - 1)}…` : value);

function splitName(name: string): { firstName: string; lastName: string } {
  const parts = name.trim().split(/\s+/);
  const lastName = parts.length > 1 ? parts.pop()! : "";
  return { firstName: short(parts.join(" "), 50), lastName: short(lastName, 50) };
}

export class AuthorizeNet {
  private readonly config: AuthorizeNetConfig;
  private readonly fetcher: typeof fetch;

  constructor(config: AuthorizeNetConfig, fetcher: typeof fetch = (input, init) => fetch(input, init)) {
    this.config = config;
    this.fetcher = fetcher;
  }

  get hostedFormUrl(): string {
    return ENDPOINTS[this.config.environment].hostedForm;
  }

  private auth() {
    return { name: this.config.apiLoginId, transactionKey: this.config.transactionKey };
  }

  private async call<T>(requestName: string, body: Record<string, unknown>): Promise<T> {
    const response = await this.fetcher(ENDPOINTS[this.config.environment].api, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ [requestName]: { merchantAuthentication: this.auth(), ...body } }),
    });
    if (!response.ok) throw new AuthorizeNetError(`Authorize.net answered HTTP ${response.status}.`);
    // Authorize.net prefixes its JSON responses with a byte order mark.
    const data = JSON.parse((await response.text()).replace(/^﻿/, "")) as {
      messages?: { resultCode?: string; message?: { code?: string; text?: string }[] };
    };
    if (data.messages?.resultCode !== "Ok") {
      const message = data.messages?.message?.[0];
      throw new AuthorizeNetError(message?.text ?? "Authorize.net refused the request.", message?.code);
    }
    return data as T;
  }

  /** Gets a one-time token for the hosted payment page (valid for 15 minutes). */
  async getHostedPaymentToken(request: HostedPaymentRequest): Promise<string> {
    const settings: Record<string, unknown> = {
      hostedPaymentReturnOptions: {
        showReceipt: false,
        url: request.returnUrl,
        urlText: "Continue",
        cancelUrl: request.cancelUrl,
        cancelUrlText: "Cancel",
      },
      hostedPaymentButtonOptions: { text: "Pay now" },
      hostedPaymentOrderOptions: { show: true, merchantName: request.merchantName },
      hostedPaymentPaymentOptions: { cardCodeRequired: true, showCreditCard: true, showBankAccount: false },
      hostedPaymentBillingAddressOptions: { show: true, required: true },
      hostedPaymentCustomerOptions: { showEmail: true, requiredEmail: false, addPaymentProfile: false },
    };

    const transactionRequest: Record<string, unknown> = {
      transactionType: "authCaptureTransaction",
      amount: money(request.amountCents),
      order: { invoiceNumber: request.invoiceNumber, description: request.description.slice(0, 255) },
      lineItems: {
        lineItem: request.lineItems.slice(0, 30).map((item) => ({
          itemId: short(item.itemId),
          name: short(item.name),
          quantity: String(item.quantity),
          unitPrice: money(item.unitPriceCents),
        })),
      },
      tax: { amount: money(request.taxCents), name: "Sales tax" },
    };
    if (request.customer.email) transactionRequest.customer = { email: request.customer.email };
    transactionRequest.billTo = splitName(request.customer.name);

    const data = await this.call<{ token: string }>("getHostedPaymentPageRequest", {
      refId: request.invoiceNumber,
      transactionRequest,
      hostedPaymentSettings: {
        setting: Object.entries(settings).map(([settingName, value]) => ({ settingName, settingValue: JSON.stringify(value) })),
      },
    });
    return data.token;
  }

  async getTransaction(transId: string): Promise<TransactionSummary> {
    const data = await this.call<{
      transaction: { transId: string; transactionStatus: string; responseCode?: number; settleAmount?: number; authAmount?: number; order?: { invoiceNumber?: string } };
    }>("getTransactionDetailsRequest", { transId });
    const transaction = data.transaction;
    return {
      transId: String(transaction.transId),
      invoiceNumber: transaction.order?.invoiceNumber ?? null,
      status: transaction.transactionStatus,
      captured: CAPTURED_STATUSES.has(transaction.transactionStatus) && (transaction.responseCode ?? 1) === 1,
      amountCents: toCents(transaction.settleAmount ?? transaction.authAmount ?? 0),
    };
  }

  /** Recent transactions not yet settled (settlement happens daily), newest first. */
  async listUnsettledTransactions(): Promise<TransactionSummary[]> {
    const data = await this.call<{
      transactions?: { transId: string; transactionStatus: string; invoiceNumber?: string; settleAmount?: number }[];
    }>("getUnsettledTransactionListRequest", {
      sorting: { orderBy: "submitTimeUTC", orderDescending: true },
      paging: { limit: 1000, offset: 1 },
    });
    return (data.transactions ?? []).map((transaction) => ({
      transId: String(transaction.transId),
      invoiceNumber: transaction.invoiceNumber ?? null,
      status: transaction.transactionStatus,
      captured: CAPTURED_STATUSES.has(transaction.transactionStatus),
      amountCents: toCents(transaction.settleAmount ?? 0),
    }));
  }
}

async function hmacSha512(key: Uint8Array<ArrayBuffer>, body: string): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(body)));
}

function sameBytes(a: Uint8Array, b: number[]): boolean {
  let difference = a.length ^ b.length;
  for (let index = 0; index < a.length; index++) difference |= a[index] ^ (b[index] ?? 0);
  return difference === 0;
}

/**
 * Checks a webhook's X-ANET-Signature header ("sha512=<hex>"), an HMAC-SHA512
 * of the raw body keyed with the account's Signature Key. Authorize.net's own
 * samples use the key hex-decoded for transaction hashes, while many webhook
 * integrations use it as text, so either is accepted; both need the secret.
 * The signature is a first filter only: the transaction is always re-read from
 * the API before an order is marked paid.
 */
export async function verifyWebhookSignature(body: string, header: string | null, signatureKey: string): Promise<boolean> {
  const match = header?.trim().match(/^sha512=([0-9a-f]{128})$/i);
  if (!match || !signatureKey) return false;
  const received = match[1].match(/../g)!.map((pair) => parseInt(pair, 16));
  const keys: Uint8Array<ArrayBuffer>[] = [new TextEncoder().encode(signatureKey)];
  if (/^([0-9a-f]{2})+$/i.test(signatureKey)) keys.push(new Uint8Array(signatureKey.match(/../g)!.map((pair) => parseInt(pair, 16))));
  for (const key of keys) {
    if (sameBytes(await hmacSha512(key, body), received)) return true;
  }
  return false;
}
