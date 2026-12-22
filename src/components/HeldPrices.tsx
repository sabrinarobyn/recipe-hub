import { useEffect, useState } from "react";
import { priceLink } from "../lib/priceCheck";
import { today } from "../lib/dates";
import { ingredientDrawingFor } from "../lib/drawings";
import { rand, shortDate } from "../lib/format";
import { useApp } from "../lib/store";
import { loadHeldPrices, resolveHeldPrice, supabaseConfigured, type HeldPrice } from "../lib/supabase";
import { Button, Letter, RoundButton } from "./blocks";
import { Icon, Modal } from "./ui";

const STORE = { woolworths: "Woolworths", checkers: "Checkers" } as const;
const heldId = (h: HeldPrice) => `${h.product_key}|${h.store}`;

/**
 * Price changes of more than 30% the daily Price Check didn't apply, for an Editor to accept or
 * dismiss. Only on the Supabase site, and only for Members who can change prices.
 */
export function useHeldPrices(notify: (message: string) => void) {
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

  const shown = canEditBook ? held.filter((h) => {
    const product = catalog.products.get(h.product_key);
    return product && priceLink(product, h.store) === h.link;
  }) : [];

  const resolve = async (h: HeldPrice, accept: boolean) => {
    const id = heldId(h);
    setBusy(id);
    try {
      await resolveHeldPrice(h, accept);
      if (accept) actions.applyStorePrice(h.product_key, h.store, { today: h.today, regular: h.regular }, today());
      setHeld((all) => all.filter((x) => heldId(x) !== id));
    } catch {
      notify("Couldn't save that. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  };

  return { held: shown, busy, resolve };
}

/** The sand block on Prices: how many need a look, and the way in. */
export function HeldPricesBlock({ count, onOpen }: { count: number; onOpen: () => void }) {
  if (!count) return null;
  return (
    <section className="cb-block cb-sand pr-held" aria-label="Prices to check">
      <div className="pr-held-head">
        <h2 className="cb-block-title">
          {count} price{count === 1 ? " needs" : "s need"} a look
        </h2>
        <Button kind="in-block" onClick={onOpen}>
          Check {count === 1 ? "it" : "them"}
        </Button>
      </div>
      <p>They moved more than 30% overnight, so we kept the old price.</p>
    </section>
  );
}

const COLOURS = ["cb-pink", "cb-sky", "cb-lime", "cb-sand"];

/** "Do these look right?": one block per held price, with Use and Keep. */
export function PriceCheck({ held, busy, resolve, onClose }: ReturnType<typeof useHeldPrices> & { onClose: () => void }) {
  const { catalog } = useApp();
  // Close once every one is done.
  useEffect(() => {
    if (!held.length) onClose();
  }, [held.length, onClose]);
  const n = held.length;
  return (
    <Modal title="Do these look right?" onClose={onClose} className="pm-page pc-page" labelledBy="pc-title">
      <div className="pm-list-head">
        <RoundButton icon="back" label="Back to prices" onClick={onClose} />
        <h1 className="pm-title" id="pc-title">
          Do these look right?
        </h1>
        <p className="cook-lede">
          We check prices every morning. {n === 1 ? "This one" : n === 2 ? "These two" : `These ${n}`} moved more than 30%, so we asked
          before changing {n === 1 ? "it" : "them"}.
        </p>
      </div>
      <div className="pc-list">
        {held.map((h, i) => {
          const p = catalog.products.get(h.product_key)!;
          const id = heldId(h);
          const was = h.was_today;
          const change = was ? Math.round((Math.abs(h.today - was) / was) * 100) : null;
          const drawing = ingredientDrawingFor(p.name);
          return (
            <section key={id} className={`cb-block ${COLOURS[i % COLOURS.length]} pc-item`} aria-label={`${p.name} at ${STORE[h.store]}`}>
              <div className="pc-name">
                <span className="pc-pic">{drawing ? <img src={drawing} alt="" loading="lazy" /> : <Letter text={p.name} />}</span>
                <span>
                  <strong className="cb-block-title">{p.name}</strong>
                  <span className="pc-store">
                    {STORE[h.store]} · found {shortDate(h.found_on)}
                  </span>
                </span>
              </div>
              <p className="pc-prices num">
                <span className="pc-was">{was != null ? rand(was) : "No price"}</span>
                <span aria-hidden="true">→</span>
                <span className="sr-only">to</span>
                <strong className="pc-now">{rand(h.today)}</strong>
              </p>
              <p>
                {change != null && `That’s ${change}% ${h.today < (was ?? 0) ? "cheaper" : "dearer"}. `}
                {h.regular > h.today && `Without the promotion it’s ${rand(h.regular)}. `}
                Open the shop’s page to see if it’s real.
              </p>
              <div className="pc-actions">
                <Button kind="in-block" disabled={busy === id} onClick={() => resolve(h, true)}>
                  Use {rand(h.today)}
                </Button>
                <Button kind="quiet" className="pc-keep" disabled={busy === id} onClick={() => resolve(h, false)}>
                  {was != null ? `Keep ${rand(was)}` : "Keep no price"}
                </Button>
              </div>
              {h.link && (
                <a className="pc-link" href={h.link} target="_blank" rel="noreferrer">
                  <Icon name="link" /> Open page
                </a>
              )}
            </section>
          );
        })}
      </div>
    </Modal>
  );
}
