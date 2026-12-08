"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { PAY_LABELS, type PayInPerson } from "../../../backend/payments/in-person.ts";
import { ID_TYPE_LABELS } from "../../../backend/compliance/handover.ts";

export type HandoverInput = {
  idType: keyof typeof ID_TYPE_LABELS;
  ageConfirmed: boolean;
  nameMatches: boolean;
  checkedBy: string;
  signerName: string;
  signature: string | null;
};

const CHECKED_BY_KEY = "hs-staff-name";

/** A finger/mouse signature pad. Produces a PNG data URL, or null while empty. */
function SignaturePad({ onChange }: { onChange: (dataUrl: string | null) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [signed, setSigned] = useState(false);

  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.current!.width, canvas.current!.height);
    context.lineWidth = 2.5;
    context.lineCap = "round";
    context.strokeStyle = "#000";
  }, []);

  const point = (event: PointerEvent<HTMLCanvasElement>) => {
    const rect = canvas.current!.getBoundingClientRect();
    return { x: ((event.clientX - rect.left) / rect.width) * canvas.current!.width, y: ((event.clientY - rect.top) / rect.height) * canvas.current!.height };
  };

  function start(event: PointerEvent<HTMLCanvasElement>) {
    drawing.current = true;
    canvas.current!.setPointerCapture(event.pointerId);
    const { x, y } = point(event);
    const context = canvas.current!.getContext("2d")!;
    context.beginPath();
    context.moveTo(x, y);
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    const { x, y } = point(event);
    const context = canvas.current!.getContext("2d")!;
    context.lineTo(x, y);
    context.stroke();
  }

  function end() {
    if (!drawing.current) return;
    drawing.current = false;
    setSigned(true);
    onChange(canvas.current!.toDataURL("image/png"));
  }

  function clear() {
    const context = canvas.current!.getContext("2d")!;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.current!.width, canvas.current!.height);
    setSigned(false);
    onChange(null);
  }

  return (
    <div className="signature">
      <canvas
        ref={canvas}
        width={600}
        height={180}
        aria-label="Signature pad: the customer signs here with a finger or mouse"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerLeave={end}
      />
      <div className="signature-bar">
        <small>{signed ? "Signed." : "Customer signs above."}</small>
        <button type="button" className="admin-link" onClick={clear}>Clear</button>
      </div>
    </div>
  );
}

/**
 * The hand-over check: photo ID type, 21+ and name match, who checked, and
 * (for deliveries and orders with vapes) the adult's printed name and signature.
 */
const formatBirthDate = (value: string) => {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
};

/** What staff should collect, and how. */
function collectText(payIn: PayInPerson | null, payTo: string | null, total: string, orderNumber: string): string {
  if (payIn === "cash") return `Collect ${total} in cash before handing over.`;
  if (payIn === "card" || !payIn) return `Collect ${total} on the Modisoft terminal before handing over.`;
  return `Customer pays ${total} by ${PAY_LABELS[payIn]} to ${payTo ?? "the shop account"} (note: ${orderNumber}). Check it arrived in the account, not just a screenshot, before handing over.`;
}

export default function HandoverForm({ customerName, totalLabel, unpaid, payIn, payTo, orderNumber, delivery, needsSignature, minimumAge, birthDate, busy, onConfirm, onBack }: {
  customerName: string;
  totalLabel: string;
  unpaid: boolean;
  /** How the customer said they'd pay, and the shop account for payment apps. */
  payIn: PayInPerson | null;
  payTo: string | null;
  orderNumber: string;
  delivery: boolean;
  needsSignature: boolean;
  minimumAge: number;
  /** Date of birth the customer gave at checkout, to compare with the ID. */
  birthDate: string | null;
  busy: boolean;
  onConfirm: (handover: HandoverInput) => void;
  onBack: () => void;
}) {
  const [paid, setPaid] = useState(false);
  const [input, setInput] = useState<HandoverInput>({ idType: "drivers_license", ageConfirmed: false, nameMatches: false, checkedBy: "", signerName: customerName, signature: null });

  useEffect(() => {
    // Remember who's working this device, so they don't retype it every time.
    const saved = window.localStorage.getItem(CHECKED_BY_KEY) ?? "";
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (saved) setInput((current) => ({ ...current, checkedBy: saved }));
  }, []);

  const ready = (!unpaid || paid) && input.ageConfirmed && input.nameMatches && input.checkedBy.trim().length >= 2 && (!needsSignature || (input.signature && input.signerName.trim()));

  return (
    <div className="order-handover">
      <p className="order-handover__title"><b>Check photo ID{delivery ? " at the door" : ""}</b></p>
      <label className="admin-field">
        ID checked
        <select className="admin-select" value={input.idType} onChange={(event) => setInput({ ...input, idType: event.target.value as HandoverInput["idType"] })}>
          {Object.entries(ID_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label className="admin-check">
        <input type="checkbox" checked={input.ageConfirmed} onChange={(event) => setInput({ ...input, ageConfirmed: event.target.checked })} />
        <span>The ID is valid, not expired, and shows the customer is <b>{minimumAge} or older</b>{birthDate && <> (date of birth given online: <b>{formatBirthDate(birthDate)}</b>)</>}.</span>
      </label>
      <label className="admin-check">
        <input type="checkbox" checked={input.nameMatches} onChange={(event) => setInput({ ...input, nameMatches: event.target.checked })} />
        <span>The name on the ID matches <b>{customerName}</b>.</span>
      </label>
      {needsSignature && (
        <>
          <label className="admin-field">
            Adult who signs (printed name)
            <input value={input.signerName} onChange={(event) => setInput({ ...input, signerName: event.target.value })} />
          </label>
          <SignaturePad onChange={(signature) => setInput((current) => ({ ...current, signature }))} />
        </>
      )}
      <label className="admin-field">
        Your name
        <input value={input.checkedBy} onChange={(event) => setInput({ ...input, checkedBy: event.target.value })} placeholder="Who checked the ID" />
      </label>
      {unpaid && (
        <>
          <p className="order-handover__pay">{collectText(payIn, payTo, totalLabel, orderNumber)}</p>
          <label className="admin-check">
            <input type="checkbox" checked={paid} onChange={(event) => setPaid(event.target.checked)} />
            <span>Payment of <b>{totalLabel}</b> received{payTo ? <> and showing in our {PAY_LABELS[payIn!]} account</> : null}.</span>
          </label>
        </>
      )}
      <p className="admin-muted">If the ID doesn’t check out, don’t hand over the order: cancel it and put the items back.</p>
      <div className="admin-actions">
        <button
          className="admin-button admin-button--primary"
          type="button"
          disabled={!ready || busy}
          onClick={() => {
            window.localStorage.setItem(CHECKED_BY_KEY, input.checkedBy.trim());
            onConfirm(input);
          }}
        >
          {delivery ? "Confirm delivered" : "Confirm pickup"}
        </button>
        <button className="admin-button admin-button--quiet" type="button" onClick={onBack}>Back</button>
      </div>
    </div>
  );
}
