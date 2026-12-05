"use client";

import { useEffect, useState } from "react";

/**
 * Sends the current page with the age gate form, so the visitor returns to it
 * after confirming. Without JavaScript the server falls back to the Referer.
 */
export default function CurrentPath() {
  const [path, setPath] = useState("");
  useEffect(() => {
    // Read after hydration: the server doesn't know the browser's location.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPath(`${window.location.pathname}${window.location.search}${window.location.hash}`);
  }, []);
  return <input type="hidden" name="next" value={path} />;
}
