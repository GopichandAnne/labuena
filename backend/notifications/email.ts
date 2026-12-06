/** Minimal Resend client (https://resend.com): one POST per email. */

export type EmailConfig = {
  apiKey: string;
  /** Sender, e.g. "La Buena Smoke & Vape <orders@example.com>", on a domain verified in Resend. */
  from: string;
  replyTo?: string;
};

export type EmailMessage = { subject: string; html: string; text: string };

export type EmailResult = { ok: true; providerId: string } | { ok: false; retryable: boolean; error: string };

export async function sendEmail(
  config: EmailConfig,
  to: string,
  message: EmailMessage,
  fetcher: typeof fetch = (input, init) => fetch(input, init),
): Promise<EmailResult> {
  let response: Response;
  try {
    response = await fetcher("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${config.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        from: config.from,
        to: [to],
        subject: message.subject,
        html: message.html,
        text: message.text,
        ...(config.replyTo ? { reply_to: config.replyTo } : {}),
      }),
    });
  } catch (error) {
    return { ok: false, retryable: true, error: `Couldn't reach Resend: ${(error as Error).message}` };
  }
  const data = (await response.json().catch(() => ({}))) as { id?: string; message?: string; name?: string };
  if (response.ok && data.id) return { ok: true, providerId: data.id };
  return {
    ok: false,
    // Rate limits and server errors may pass; validation errors (bad address, unverified domain) won't.
    retryable: response.status === 429 || response.status >= 500,
    error: `${data.message ?? `Resend answered HTTP ${response.status}`}${data.name ? ` (${data.name})` : ""}`.slice(0, 300),
  };
}
