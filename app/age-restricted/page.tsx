import type { Metadata } from "next";
import Link from "next/link";
import { MINIMUM_AGE } from "../../backend/age/gate.ts";
import "../(shop)/age-gate.css";

export const metadata: Metadata = { title: "Adults only | La Buena Smoke & Vape", robots: { index: false, follow: false } };

export default function AgeRestrictedPage() {
  return (
    <main className="age-gate">
      <div className="age-gate__card">
        <img src="/man-logo-mark.svg" alt="" width="72" height="72" />
        <p className="age-gate__eyebrow">La Buena Smoke &amp; Vape</p>
        <h1>{`Sorry, you must be ${MINIMUM_AGE} or older.`}</h1>
        <p>{`This site is only for adults ${MINIMUM_AGE} and over. Thanks for understanding.`}</p>
        <Link className="button button--glass" href="/">I made a mistake</Link>
      </div>
    </main>
  );
}
