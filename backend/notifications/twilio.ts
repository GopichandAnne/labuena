/** Minimal Twilio Programmable Messaging client (REST API, form-encoded). */

export type TwilioConfig = {
  accountSid: string;
  authToken: string;
  /** Either a Messaging Service SID (MG...), which is what 10DLC registration uses, or a sending number in E.164. */
  messagingServiceSid?: string;
  from?: string;
};

export type SendResult =
  | { ok: true; providerId: string }
  | { ok: false; optedOut: boolean; retryable: boolean; error: string };

/** Twilio error 21610: the recipient replied STOP. */
const OPTED_OUT = 21610;
/** Errors that won't succeed on retry (bad number, can't receive SMS, landline...). */
const PERMANENT = new Set([21211, 21214, 21612, 21614, 21408, 21610]);

export async function sendSms(config: TwilioConfig, to: string, body: string, fetcher: typeof fetch = (input, init) => fetch(input, init)): Promise<SendResult> {
  const form = new URLSearchParams({ To: to, Body: body });
  if (config.messagingServiceSid) form.set("MessagingServiceSid", config.messagingServiceSid);
  else if (config.from) form.set("From", config.from);

  let response: Response;
  try {
    response = await fetcher(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(config.accountSid)}/Messages.json`, {
      method: "POST",
      headers: {
        authorization: `Basic ${btoa(`${config.accountSid}:${config.authToken}`)}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: form,
    });
  } catch (error) {
    return { ok: false, optedOut: false, retryable: true, error: `Couldn't reach Twilio: ${(error as Error).message}` };
  }

  const data = (await response.json().catch(() => ({}))) as { sid?: string; code?: number; message?: string };
  if (response.ok && data.sid) return { ok: true, providerId: data.sid };
  const code = data.code ?? 0;
  return {
    ok: false,
    optedOut: code === OPTED_OUT,
    retryable: !PERMANENT.has(code) && response.status !== 401 && response.status !== 400,
    error: `${data.message ?? `Twilio answered HTTP ${response.status}`}${code ? ` (error ${code})` : ""}`.slice(0, 300),
  };
}

/** "(512) 555-0134" -> "+15125550134". Order phones are stored as normalized US numbers. */
export function toE164(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  const national = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  return /^[2-9]\d{9}$/.test(national) ? `+1${national}` : null;
}
