import { env } from "cloudflare:workers";
import type { TwilioConfig } from "./twilio.ts";
import type { ShopInfo } from "./messages.ts";
import type { EmailConfig } from "./email.ts";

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
    name: "La Buena Smoke & Vape",
    // Texts never say "vape": carriers filter tobacco/vape wording (CTIA SHAFT rules).
    smsName: "La Buena",
    address: "10014 N Lamar Blvd, Austin",
    phone: "(512) 568-7868",
    siteUrl: /^https:\/\//.test(siteUrl) ? siteUrl : null,
  };
}

/**
 * Email receipts turn on once the RESEND_API_KEY secret and the EMAIL_FROM var
 * (a sender on a domain verified in Resend) are set.
 */
export function emailConfig(): EmailConfig | null {
  const vars = env as unknown as Record<string, unknown>;
  const apiKey = text(vars.RESEND_API_KEY);
  const from = text(vars.EMAIL_FROM);
  if (!apiKey || !from) return null;
  return { apiKey, from, replyTo: text(vars.EMAIL_REPLY_TO) || undefined };
}
