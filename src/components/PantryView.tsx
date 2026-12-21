import { useMemo, useState } from "react";
import type { Open } from "../App";
import { today } from "../lib/dates";
import { addToPantry, clearPantryItem, correctPantry, type PantryItem } from "../lib/kitchen";
import { qty, shortDate } from "../lib/format";
import { useApp, usePantry } from "../lib/store";
import { LAPTOP, useMedia } from "../lib/useMedia";
import type { Product } from "../types";
import { Button, Empty, RoundButton } from "./blocks";
import { CookList, useSuggestions } from "./PantrySuggestions";
import { ProductPicture } from "./PricesView";
import { Icon, NumberField } from "./ui";

/** Aisles take the block colours in turn, so neighbouring blocks never match. */
const PANTRY_COLOURS = ["cb-lime", "cb-pink", "cb-sky", "cb-sand"];

/** The Member's private Pantry: what's left of each Product, worked out from their pantry history. */
export function PantryView({ open }: { open: Open }) {
  const { catalog, actions } = useApp();
  const pantry = usePantry();
  const wide = useMedia(LAPTOP);
  const suggestions = useSuggestions();
  const [adding, setAdding] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [productKey, setProductKey] = useState("");
  const [amount, setAmount] = useState<number | null>(null);

  const sections = useMemo(() => {
    const m = new Map<string, { item: PantryItem; product: Product }[]>();
    for (const item of pantry.values()) {
      const product = catalog.products.get(item.productKey);
      // A Product deleted from the catalogue has nothing to show.
      if (!product) continue;
      const arr = m.get(product.section) ?? [];
      arr.push({ item, product });
      m.set(product.section, arr);
    }
    for (const arr of m.values()) arr.sort((a, b) => a.product.name.localeCompare(b.product.name));
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [pantry, catalog]);
  const count = sections.reduce((n, [, rows]) => n + rows.length, 0);

  const products = useMemo(() => [...catalog.productList].sort((a, b) => a.name.localeCompare(b.name)), [catalog]);
  const picked = catalog.products.get(productKey);

  const add = () => {
    if (!picked || !amount || amount <= 0) return;
    actions.updatePantry((h) => addToPantry(h, picked.key, amount, today()));
    open.notify(`Added ${qty(amount, picked.unit)} ${picked.name} to your pantry`);
    setProductKey("");
    setAmount(null);
    setAdding(false);
  };

  const addForm = adding && (
    <form
      className="cb-block cb-sand pn-add"
      onSubmit={(e) => {
        e.preventDefault();
        add();
      }}
    >
      <h2 className="cb-block-title">Add something you have</h2>
      <div className="cb-field">
        <label htmlFor="pantry-product">What is it?</label>
        <select id="pantry-product" className="re-select pn-white" value={productKey} onChange={(e) => setProductKey(e.target.value)}>
          <option value="">Choose a product…</option>
          {products.map((p) => (
            <option key={p.key} value={p.key}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
      <div className="cb-field">
        <label htmlFor="pantry-amount">How much?</label>
        <div className="cb-input">
          <NumberField id="pantry-amount" className="" value={amount} onCommit={setAmount} placeholder={picked ? `In ${picked.unit}` : "Amount"} />
          {picked && <span className="cb-unit">{picked.unit}</span>}
        </div>
      </div>
      <div className="pn-add-buttons">
        <button className="cb-btn cb-btn-in-block" type="submit" disabled={!picked || !amount || amount <= 0}>
          Add it
        </button>
        <Button kind="quiet" className="re-white" onClick={() => setAdding(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );

  const aisles =
    sections.length === 0 ? (
      <Empty
        title="Nothing at home yet"
        colour="sky"
        action={
          <Button kind="in-block" onClick={() => open.goTo("list")}>
            Go to the list
          </Button>
        }
      >
        Tick things off your shopping list and they go in here. Or add something you have with the +.
      </Empty>
    ) : (
      sections.map(([section, rows], i) => (
        <section key={section} className={`cb-block ${PANTRY_COLOURS[i % PANTRY_COLOURS.length]} pn-aisle`} aria-label={section}>
          <h2 className="cb-block-title">{section}</h2>
          <ul className="pn-items">
            {rows.map(({ item, product }) => (
              <PantryRow
                key={item.productKey}
                item={item}
                product={product}
                open={openKey === item.productKey}
                onToggle={() => setOpenKey(openKey === item.productKey ? null : item.productKey)}
              />
            ))}
          </ul>
        </section>
      ))
    );

  const teaser = !wide && suggestions.length > 0 && (
    <button type="button" className="cb-block cb-olive pn-cook" onClick={open.cook}>
      <span className="pn-cook-text">See what you can cook with it</span>
      <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
        <path d="M5 12h14m-6-6 6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );

  return (
    <section className="view pn">
      <div className="pn-head">
        <div>
          <h1>Pantry</h1>
          <p>
            {count === 0 ? "Nothing at home yet." : `${count} thing${count === 1 ? "" : "s"} at home.`} Only you see this.
          </p>
        </div>
        {wide ? (
          <div className="pr-head-buttons">
            <Button kind="quiet" onClick={() => open.goTo("list")}>
              Shopping list
            </Button>
            <Button kind="main" onClick={() => setAdding(true)}>
              <Icon name="plus" /> Add something you have
            </Button>
          </div>
        ) : (
          <RoundButton icon="plus" label="Add something you have" onClick={() => setAdding(true)} />
        )}
      </div>
      {wide ? (
        <div className="pn-grid">
          <div className="pn-aisles">
            {addForm}
            {aisles}
          </div>
          {suggestions.length > 0 && (
            <div className="pn-cook-col">
              <h2 className="pn-cook-title">Cook with what you’ve got</h2>
              <CookList open={open} />
            </div>
          )}
        </div>
      ) : (
        <div className="cb-stack">
          {addForm}
          {teaser}
          {aisles}
        </div>
      )}
    </section>
  );
}

/** How much a tap of − or + changes: a tenth of the pack, rounded to something sensible. */
function stepFor(product: Product): number {
  if (product.unit !== "g" && product.unit !== "ml") return 1;
  const tenth = (product.packSize ?? 500) / 10;
  return tenth >= 100 ? 100 : tenth >= 50 ? 50 : tenth >= 10 ? 10 : 5;
}

function PantryRow({ item, product, open, onToggle }: { item: PantryItem; product: Product; open: boolean; onToggle: () => void }) {
  const { actions } = useApp();
  const correct = (n: number | null) => {
    if (n == null || n === item.amount || n < 0) return;
    if (n === 0) return actions.updatePantry((h) => clearPantryItem(h, item.productKey, today()));
    actions.updatePantry((h) => correctPantry(h, item.productKey, n, today()));
  };
  const step = stepFor(product);
  const when = item.lastGot ? `Got ${shortDate(item.lastGot)}` : "Added by hand";
  if (!open)
    return (
      <li>
        <button type="button" className="cb-row pn-row" onClick={onToggle} aria-label={`${product.name}, ${qty(item.amount, product.unit)} left. Change it`}>
          <span className="cb-row-pic">
            <ProductPicture name={product.name} />
          </span>
          <span className="cb-row-text">
            <span className="cb-row-name">{product.name}</span>
            <span className="cb-row-facts">{when}</span>
          </span>
          <span className="pn-amount">{qty(item.amount, product.unit)}</span>
        </button>
      </li>
    );
  return (
    <li className="pn-open">
      <div className="pn-open-head">
        <span className="cb-row-pic">
          <ProductPicture name={product.name} />
        </span>
        <span className="cb-row-text">
          <span className="cb-row-name">{product.name}</span>
          <span className="cb-row-facts">How much is left?</span>
        </span>
        <button type="button" className="pn-close" onClick={onToggle} aria-label="Done">
          <Icon name="check" size={20} />
        </button>
      </div>
      <div className="pn-stepper">
        <RoundButton icon="minus" label={`${qty(step, product.unit)} less`} onClick={() => correct(Math.max(0, item.amount - step))} />
        <label className="pn-qty">
          <NumberField
            id={`pantry-correct-${item.productKey}`}
            className=""
            value={item.amount}
            onCommit={correct}
            ariaLabel={`How much ${product.name} is left (${product.unit})`}
          />
          <span>{product.unit === "ea" ? "" : product.unit}</span>
        </label>
        <RoundButton icon="plus" label={`${qty(step, product.unit)} more`} onClick={() => correct(item.amount + step)} />
        <Button kind="happy" className="pn-gone" onClick={() => actions.updatePantry((h) => clearPantryItem(h, item.productKey, today()))}>
          All gone
        </Button>
      </div>
    </li>
  );
}
