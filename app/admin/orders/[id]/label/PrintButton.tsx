"use client";

export default function PrintButton() {
  return (
    <button type="button" className="label-print" onClick={() => window.print()}>
      Print label
    </button>
  );
}
