import { cookies } from "next/headers";
import { AGE_COOKIE, isAgeConfirmed } from "../../backend/age/gate.ts";
import AgeGate from "./AgeGate";
import "./age-gate.css";

/**
 * Every shop page sits behind the 21+ gate. The page is still rendered in full
 * underneath (so search engines can read it), but it's inert until the
 * visitor confirms their age.
 */
export default async function ShopLayout({ children }: { children: React.ReactNode }) {
  if (isAgeConfirmed((await cookies()).get(AGE_COOKIE)?.value)) return children;

  return (
    <>
      <div className="age-gated" inert>{children}</div>
      <AgeGate />
    </>
  );
}
