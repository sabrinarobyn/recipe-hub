import { useEffect, useState } from "react";
import { today } from "../lib/dates";
import { rand, shortDate } from "../lib/format";
import { useApp } from "../lib/store";
import { loadHeldPrices, resolveHeldPrice, supabaseConfigured, type HeldPrice } from "../lib/supabase";

const STORE = { woolworths: "Woolworths", checkers: "Checkers" } as const;

/**
 * Price changes of more than 30% the daily Price Check didn't apply, for an Editor to accept or
 * dismiss. Shown only on the Supabase site, to Members who can change prices.
 */
export function HeldPrices({ notify }: { notify: (message: string) => void }) {
  const { account, canEditBook, catalog, actions } = useApp();
  const [held, setHeld] = useState<HeldPrice[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!supabaseConfigured || !account || !canEditBook) return;
    let live = true;
    loadHeldPrices()
      .then((h) => live && setHeld(h))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [account, canEditBook]);

  const shown = held.filter((h) => catalog.products.has(h.product_key));
  if (!canEditBook || !shown.length) return null;

  const resolve = async (h: HeldPrice, accept: boolean) => {
    const id = `${h.product_key}|${h.store}`;
    setBusy(id);
    try {
      await resolveHeldPrice(h, accept);
      if (accept) actions.applyStorePrice(h.product_key, h.store, { today: h.today, regular: h.regular }, today());
      setHeld((all) => all.filter((x) => `${x.product_key}|${x.store}` !== id));
    } catch {
      notify("Couldn't save that. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="held-prices banner banner-warn" aria-label="Price changes to check">
      <p>
        <strong>
          {shown.length} price change{shown.length === 1 ? "" : "s"} to check.
        </strong>{" "}
        The daily price check found these moved more than 30%, which is often a misread page or a changed product. Open the
        link to compare, then accept or dismiss.
      </p>
      <ul>
        {shown.map((h) => {
          const p = catalog.products.get(h.product_key)!;
          const id = `${h.product_key}|${h.store}`;
          return (
            <li key={id}>
              <a href={h.link} target="_blank" rel="noreferrer">
                {p.name}
              </a>{" "}
              at {STORE[h.store]}: {h.was_today != null ? rand(h.was_today) : "no price"} → <strong>{rand(h.today)}</strong>
              {h.regular > h.today && <> (regular {rand(h.regular)})</>}
              <span className="held-date"> · {shortDate(h.found_on)}</span>
              <span className="held-actions">
                <button className="btn btn-primary" disabled={busy === id} onClick={() => resolve(h, true)}>
                  Accept
                </button>
                <button className="btn" disabled={busy === id} onClick={() => resolve(h, false)}>
                  Dismiss
                </button>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
