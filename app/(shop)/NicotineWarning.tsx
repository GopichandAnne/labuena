import { NICOTINE_WARNING, TEXAS_ECIG_NOTICE } from "../../backend/compliance/rules.ts";

/**
 * The FDA-required warning for advertising of covered tobacco products
 * (21 CFR 1143.3): black bold Helvetica/Arial on white, at least 12 point,
 * framed by a border in the text color, at the top of the advertisement.
 */
export function NicotineWarning({ compact = false }: { compact?: boolean }) {
  return (
    <p className={`nicotine-warning${compact ? " nicotine-warning--compact" : ""}`} role="note">
      {NICOTINE_WARNING}
    </p>
  );
}

/** Texas Health & Safety Code §161.454(b) notice for e-cigarette delivery sales. */
export function TexasVapeNotice() {
  return <p className="texas-vape-notice">{TEXAS_ECIG_NOTICE}</p>;
}
