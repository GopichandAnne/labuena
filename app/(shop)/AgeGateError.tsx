"use client";

import { useEffect, useState } from "react";

/** Shown when the date of birth entered wasn't a real date. */
export default function AgeGateError() {
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setInvalid(new URLSearchParams(window.location.search).get("age") === "invalid");
  }, []);
  return invalid ? <p className="age-gate__error" role="alert">That date of birth isn’t valid. Please check it and try again.</p> : null;
}
