import { env } from "cloudflare:workers";
import type { TwilioConfig } from "./twilio.ts";
import type { ShopInfo } from "./messages.ts";

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/**
 * Texting turns on once TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN are set (as
 * secrets) along with TWILIO_MESSAGING_SERVICE_SID or TWILIO_FROM (vars).
 */
export function twilioConfig(): TwilioConfig | null {
  const vars = env as unknown as Record<string, unknown>;
  const accountSid = text(vars.TWILIO_ACCOUNT_SID);
  const authToken = text(vars.TWILIO_AUTH_TOKEN);
  const messagingServiceSid = text(vars.TWILIO_MESSAGING_SERVICE_SID) || undefined;
  const from = text(vars.TWILIO_FROM) || undefined;
  if (!accountSid || !authToken || (!messagingServiceSid && !from)) return null;
  return { accountSid, authToken, messagingServiceSid, from };
}

export function shopInfo(): ShopInfo {
  const siteUrl = text((env as unknown as Record<string, unknown>).SITE_URL);
  return {
    name: "# Smoke Shop",
    address: "10014 N Lamar Blvd, Austin",
    phone: "(512) 568-7868",
    siteUrl: /^https:\/\//.test(siteUrl) ? siteUrl : null,
  };
}
