import { useEffect, useState } from "react";

/** True while the CSS media query matches. False where matchMedia is missing (tests, old browsers). */
export function useMedia(query: string): boolean {
  const get = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(query).matches;
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(query);
    const onChange = () => setMatches(mq.matches);
    onChange();
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, [query]);
  return matches;
}

/** The laptop layouts: seven day columns, side-by-side recipe page, shopping rows. */
export const LAPTOP = "(min-width: 1100px)";
