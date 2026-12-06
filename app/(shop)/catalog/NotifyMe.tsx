"use client";

import { useState, type FormEvent } from "react";

const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

/** "Notify me when it's back" for a sold-out product: one text or email, once. */
export default function NotifyMe({ sku, name, channels }: { sku: string; name: string; channels: ("sms" | "email")[] }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<{ kind: "idle" | "sending" | "done" | "error"; message?: string }>({ kind: "idle" });
  const [phone, setPhone] = useState("");

  if (!channels.length) return <button className="button button--primary shop-add" type="button" disabled>Out of stock</button>;
  if (state.kind === "done") return <p className="notify-me__done" role="status">{state.message}</p>;
  if (!open) {
    return (
      <button className="button button--primary shop-add" type="button" onClick={() => setOpen(true)} aria-label={`${name} is out of stock. Get notified when it's back`}>
        Notify me when it’s back
      </button>
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setState({ kind: "sending" });
    const response = await fetch(`${basePath}/api/stock-alerts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sku, phone: form.get("phone") ?? "", email: form.get("email") ?? "", smsConsent: form.get("smsConsent") === "on" }),
    }).catch(() => null);
    const body = (await response?.json().catch(() => ({}))) as { error?: string; channels?: string[] };
    if (!response?.ok) return setState({ kind: "error", message: body.error ?? "Couldn't save that. Please try again." });
    setState({ kind: "done", message: `We’ll ${body.channels?.includes("sms") ? "text" : "email"} you once when it’s back.` });
  }

  return (
    <form className="notify-me" onSubmit={submit}>
      <p>Out of stock. We’ll let you know once when it’s back.</p>
      {channels.includes("sms") && (
        <label>
          Phone
          <input name="phone" type="tel" autoComplete="tel" maxLength={30} value={phone} onChange={(event) => setPhone(event.target.value)} />
        </label>
      )}
      {channels.includes("sms") && phone.trim() && (
        <label className="notify-me__consent">
          <input type="checkbox" name="smsConsent" required />
          <span>Text me once when it’s back. Msg &amp; data rates may apply. Reply STOP to opt out.</span>
        </label>
      )}
      {channels.includes("email") && (
        <label>
          Email
          <input name="email" type="email" autoComplete="email" maxLength={120} />
        </label>
      )}
      {state.kind === "error" && <p className="checkout-error" role="alert">{state.message}</p>}
      <div className="notify-me__actions">
        <button className="button button--primary" type="submit" disabled={state.kind === "sending"}>Notify me</button>
        <button className="button button--glass" type="button" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}
