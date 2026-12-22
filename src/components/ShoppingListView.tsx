import { useMemo, useState, type ReactNode } from "react";
import type { Open } from "../App";
import { basketTotals, compareStores, shoppingEstimate, usageEstimate, STORE_NAMES, type LooseItem, type ShoppingItem } from "../lib/costing";
import { addDays, dayName, today, weekLabel } from "../lib/dates";
import { LAPTOP, useMedia } from "../lib/useMedia";
import { tickGot, untickGot, untickWeek, weekNetting } from "../lib/kitchen";
import { packLabel, qty, rand, randTotal, shortDate, uid } from "../lib/format";
import { toCsv } from "../lib/csv";
import { saveFile } from "../lib/storage";
import { emptyList, seed, useApp } from "../lib/store";
import { WeekSwitch } from "./PlanView";
import { Icon, NumberField } from "./ui";

export function ShoppingListView({ open, week, setWeek }: { open: Open; week: string; setWeek: (w: string) => void }) {
  const { data, catalog, actions } = useApp();
  const end = addDays(week, 6);
  const entries = useMemo(
    () => data.plan.filter((e) => e.date >= week && e.date <= end && catalog.recipes.has(e.recipeId)),
    [data.plan, week, end, catalog],
  );
  const wl = data.lists[week] ?? emptyList();
  // Keep Got ticked only while it covers the remaining meals.
  const netting = useMemo(() => weekNetting(data.pantry, week, wl), [data.pantry, week, wl]);
  const comparison = useMemo(() => compareStores(entries, catalog, netting), [entries, catalog, netting]);
  const store = catalog.store ?? "woolworths";
  const other = store === "checkers" ? "woolworths" : "checkers";
  const list = comparison[store];
  const visible = new Set(wl.extras.map((extra) => extra.id));
  for (const item of list.items) if (!item.needsNewTick && !item.coveredByPantry) visible.add(item.product.key);
  const got = new Set(wl.got.filter((key) => visible.has(key)));
  const wide = useMedia(LAPTOP);
  const [extraText, setExtraText] = useState("");
  const [extraPrice, setExtraPrice] = useState<number | null>(null);

  const totals = basketTotals(comparison, wl.extras);
  const estimate = totals[store];
  const used = usageEstimate(list);
  const toBuy = list.items.filter((i) => !i.coveredByPantry);
  const fromPantry = list.items.filter((i) => i.fromPantry > 0).length;
  const notAtCheckers = comparison.checkers.fallbacks;
  const remaining = toBuy.filter((i) => !got.has(i.product.key)).length + wl.extras.filter((x) => !got.has(x.id)).length;

  const sections = useMemo(() => {
    const m = new Map<string, ShoppingItem[]>();
    for (const item of list.items) {
      const arr = m.get(item.product.section) ?? [];
      arr.push(item);
      m.set(item.product.section, arr);
    }
    return [...m.entries()];
  }, [list]);

  /** "Buy anyway" ignores the Pantry for one item; pressing it again goes back to using the Pantry. */
  const toggleBuyAnyway = (key: string) =>
    actions.updateList(week, (l) => {
      const keys = l.buyAnyway ?? [];
      return { ...l, buyAnyway: keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key] };
    });

  /** Ticking Got puts a Product into the Pantry; un-ticking takes exactly that back out. Extras stay out. */
  const toggleGot = (key: string) =>
    actions.updateListAndPantry(week, (l, history) =>
      got.has(key)
        ? [{ ...l, got: l.got.filter((k) => k !== key) }, untickGot(history, week, key)]
        : [{ ...l, got: [...new Set([...l.got, key])] }, tickGot(history, week, list, key, today())],
    );

  const untickAll = () =>
    actions.updateListAndPantry(week, (l, history) => [
      { ...l, got: l.got.filter((key) => !got.has(key)) },
      untickWeek(history, week, [...got]),
    ]);

  const addExtra = () => {
    const text = extraText.trim();
    if (!text) return;
    actions.updateList(week, (l) => ({ ...l, extras: [...l.extras, { id: uid(), text, price: extraPrice }] }));
    setExtraText("");
    setExtraPrice(null);
  };

  // These are still shopping needs even though no pack or price is available.
  const unpriced = [
    { title: "Not at Woolworths", hint: "Buy these somewhere else.", items: list.missing },
    { title: "Not costed yet", hint: "These lines have no product or amount. Edit the recipe to fix them.", items: list.problems },
  ];
  const source = (item: LooseItem) => catalog.recipes.get(item.recipeId)?.name ?? item.recipeId;

  const asText = () => {
    const lines = [`Shopping list, ${weekLabel(week)}, ${STORE_NAMES[store]} (${estimate == null ? "incomplete prices" : "estimate " + randTotal(estimate)})`, ""];
    for (const [section, items] of sections) {
      const buy = items.filter((i) => !i.coveredByPantry);
      if (!buy.length) continue;
      lines.push(section.toUpperCase());
      for (const i of buy) lines.push(`☐ ${i.offer.name}${i.packs != null && i.packs > 1 ? ` ×${i.packs}` : ""}  ${rand(i.cost)}`);
      lines.push("");
    }
    if (wl.extras.length) {
      lines.push("EXTRAS");
      for (const x of wl.extras) lines.push(`☐ ${x.text}${x.price != null ? `  ${rand(x.price)}` : ""}`);
      lines.push("");
    }
    for (const { title, items } of unpriced) {
      if (!items.length) continue;
      lines.push(title.toUpperCase());
      for (const item of items) lines.push(`☐ ${item.text} — ${source(item)}`);
      lines.push("");
    }
    const basics = uniqueTexts(list.basics);
    if (basics.length) lines.push(`Check the pantry for: ${basics.join(", ")}`);
    return lines.join("\n").trim();
  };

  const copy = async () => {
    const text = asText();
    try {
      await navigator.clipboard.writeText(text);
      open.notify("Copied the list. Paste it into WhatsApp or Notes.");
    } catch {
      setShowText(text);
    }
  };
  const [showText, setShowText] = useState<string | null>(null);

  const downloadCsv = async () => {
    const rows = toBuy.map((i) => ({
      Section: i.product.section,
      Store: STORE_NAMES[i.offer.store],
      Product: i.offer.name,
      Needed: qty(i.toBuy, i.product.unit),
      Packs: i.packs,
      "Pack price (R)": i.offer.price?.toFixed(2) ?? "",
      "Cost (R)": i.cost?.toFixed(2) ?? "",
      For: [...new Set(i.uses.map((u) => catalog.recipes.get(u.recipeId)?.name))].join("; "),
    }));
    for (const x of wl.extras) rows.push({ Section: "Extras", Store: "", Product: x.text, Needed: "", Packs: 1, "Pack price (R)": "", "Cost (R)": x.price?.toFixed(2) ?? "", For: "" });
    for (const { title, items } of unpriced) {
      for (const item of items) {
        rows.push({
          Section: title, Store: "", Product: looseLabel(item), Needed: item.text,
          Packs: null, "Pack price (R)": "", "Cost (R)": "", For: source(item),
        });
      }
    }
    const ok = await saveFile(`shopping-list-${week}.csv`, toCsv(rows), "text/csv");
    if (!ok) open.notify("Downloads aren't available here. Use Copy list instead.");
  };

  const [details, setDetails] = useState(false);
  const extraForm = (
    <form
      className="extra-form"
      onSubmit={(e) => {
        e.preventDefault();
        addExtra();
      }}
    >
      <input id="extra-text" className="input" placeholder="Add something else (e.g. dishwasher tabs)" value={extraText} onChange={(e) => setExtraText(e.target.value)} />
      <NumberField id="extra-price" className="input input-price" value={extraPrice} onCommit={setExtraPrice} placeholder="R (optional)" ariaLabel="Price" />
      <button className="btn" type="submit">
        <Icon name="plus" /> Add
      </button>
    </form>
  );

  const hasMeals = entries.length > 0;
  if (!hasMeals && wl.extras.length === 0) {
    return (
      <section className="view sh">
        <div className="sh-head">
          <h1>Shopping</h1>
        </div>
        <WeekSwitch week={week} setWeek={setWeek} />
        <div className="sh-empty">
          <p>Plan meals for {weekLabel(week)} or start your shopping list with extras.</p>
          <button className="cb-pill on" onClick={() => open.goTo("plan")}>
            Go to the week
          </button>
        </div>
        <section className="sh-aisle" style={{ background: SECTION_COLOURS[0] }} aria-label="Extras">
          <h2>Extras</h2>
          {extraForm}
        </section>
      </section>
    );
  }

  const blockColour = (i: number) => SECTION_COLOURS[i % SECTION_COLOURS.length];
  return (
    <section className="view sh">
      <div className="sh-head">
        <h1>Shopping</h1>
        <p className="sh-total">
          <strong className="num">{randTotal(estimate)}</strong>
          <span>{remaining === 0 ? "All ticked off" : `${remaining} to go`}</span>
        </p>
      </div>
      <WeekSwitch week={week} setWeek={setWeek} />
      <div className="sh-actions">
        <button className="cb-pill" aria-pressed={details} onClick={() => setDetails((d) => !d)}>
          {details ? "Hide details" : "Show details"}
        </button>
        <button className="cb-pill" onClick={copy}>
          <Icon name="copy" /> Copy list
        </button>
        <button className="cb-pill" onClick={downloadCsv}>
          <Icon name="download" /> CSV
        </button>
        {got.size > 0 && (
          <button className="cb-pill" onClick={untickAll}>
            Untick all
          </button>
        )}
      </div>

      {!details && wide && (
        <ShoppingBoard
          sections={sections}
          got={got}
          entries={entries}
          estimate={estimate}
          remaining={remaining}
          inTrolley={got.size}
          weekTitle={weekLabel(week)}
          extras={wl.extras}
          extraCost={totals.extraCost}
          extraForm={extraForm}
          onToggle={toggleGot}
        />
      )}
      {!details && !wide && (
        <div className="cb-stack">
          {sections.map(([section, items], i) => {
            const sectionCost = items.reduce<number | null>(
              (sum, item) => sum == null || item.cost == null ? null : sum + item.cost, 0,
            );
            return (
              <section key={section} className="sh-aisle" style={{ background: blockColour(i) }} aria-label={section}>
                <h2>{section}</h2>
                <p className="sh-aisle-cost num">{randTotal(sectionCost)}</p>
                <ul className="sh-pills">
                  {items.map((item) => {
                    const k = item.product.key;
                    const isCovered = item.coveredByPantry;
                    const isGot = got.has(k) && !isCovered;
                    return (
                      <li key={k}>
                        <button
                          className={`sh-pill${isGot ? " is-got" : ""}${isCovered ? " is-covered" : ""}`}
                          aria-pressed={isCovered ? undefined : isGot}
                          disabled={isCovered}
                          onClick={() => toggleGot(k)}
                          title={isCovered ? "Covered by your Pantry" : isGot ? "Got: tap to untick" : "Tap when it's in the trolley"}
                        >
                          {isGot && <Icon name="check" size={16} />}
                          <span className="sh-pill-name">{item.offer.name}</span>
                          <span className="sh-pill-qty">{isCovered ? "in Pantry" : item.packs != null && item.packs > 1 ? `×${item.packs}` : ""}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
          <section className="sh-aisle" style={{ background: blockColour(sections.length) }} aria-label="Extras">
            <h2>Extras</h2>
            {wl.extras.length > 0 && <p className="sh-aisle-cost num">{randTotal(totals.extraCost)}</p>}
            {wl.extras.length > 0 && (
              <ul className="sh-pills">
                {wl.extras.map((x) => (
                  <li key={x.id}>
                    <button className={`sh-pill${got.has(x.id) ? " is-got" : ""}`} aria-pressed={got.has(x.id)} onClick={() => toggleGot(x.id)}>
                      {got.has(x.id) && <Icon name="check" size={16} />}
                      <span className="sh-pill-name">{x.text}</span>
                      {x.price != null && <span className="sh-pill-qty">{rand(x.price)}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {extraForm}
          </section>
        </div>
      )}

      <div className={`list-layout${details ? "" : " sh-summary-only"}`}>
        <aside className="receipt" aria-label="Estimate">
          <p className="receipt-title">
            {STORE_NAMES[store]} · {weekLabel(week)}
          </p>
          <dl>
            {hasMeals && (
              <div>
                <dt>{toBuy.length} products, full packs</dt>
                <dd>{randTotal(shoppingEstimate(list))}</dd>
              </div>
            )}
            {fromPantry > 0 && (
              <div>
                <dt>From your Pantry</dt>
                <dd>
                  {fromPantry} item{fromPantry === 1 ? "" : "s"}
                </dd>
              </div>
            )}
            {wl.extras.length > 0 && (
              <div>
                <dt>Extras</dt>
                <dd>{randTotal(totals.extraCost)}</dd>
              </div>
            )}
          </dl>
          <div className="receipt-total">
            <span>To spend</span>
            <span>{randTotal(estimate)}</span>
          </div>
          {hasMeals ? (
            <>
              <p className="receipt-note">
                {used != null && <>The recipes use about {randTotal(used)} of this. </>}Ticking a product adds it to your Pantry. Extras stay out.
              </p>
              <div className="compare">
                <p className="compare-title">Same list at each store</p>
                <dl>
                  <div className={store === "woolworths" ? "is-current" : ""}>
                    <dt>Woolworths</dt>
                    <dd>{randTotal(totals.woolworths)}</dd>
                  </div>
                  <div className={store === "checkers" ? "is-current" : ""}>
                    <dt>
                      Checkers
                      {notAtCheckers > 0 && <span className="compare-note"> ({notAtCheckers} at Woolworths price)</span>}
                    </dt>
                    <dd>{randTotal(totals.checkers)}</dd>
                  </div>
                  {totals.split != null && (
                    <div className="compare-split">
                      <dt>
                        Cheapest of each
                        <span className="compare-note"> ({comparison.splitCheckers} from Checkers)</span>
                      </dt>
                      <dd>{randTotal(totals.split)}</dd>
                    </div>
                  )}
                </dl>
                {totals.split == null && (
                  <p className="receipt-note">Some prices are missing. A dash means the full cost is unknown.</p>
                )}
                {totals.woolworths != null && totals.checkers != null && Math.abs(totals.woolworths - totals.checkers) >= 1 && (
                  <p className="compare-verdict">
                    {totals.checkers < totals.woolworths ? "Checkers" : "Woolworths"} is {randTotal(Math.abs(totals.woolworths - totals.checkers))} cheaper for this list.
                  </p>
                )}
              </div>
              <p className="receipt-note">
                {catalog.basis === "today" ? "Shelf prices incl. promotions" : "Regular prices (no promotions)"}. Woolworths prices from{" "}
                woolworths.co.za, {shortDate(seed.pricesCaptured)}; Checkers prices from checkers.co.za listings,{" "}
                {shortDate(seed.checkersCaptured ?? seed.pricesCaptured)}, unless you've updated them.
              </p>
            </>
          ) : (
            <p className="receipt-note">
              {estimate == null && "Add a price for every extra to see the total. "}Ticking extras leaves your Pantry unchanged.
            </p>
          )}
          <p className="receipt-progress">
            {remaining === 0 ? "All ticked off" : `${remaining} left to pick up`}
            {got.size > 0 && (
              <button className="text-link" onClick={untickAll}>
                Untick all
              </button>
            )}
          </p>
          {list.unpriced > 0 && <p className="flag flag-bad">{list.unpriced} item(s) need a price or pack size</p>}
        </aside>

        {details && (
        <div className="list-body">
          {sections.map(([section, items]) => (
            <div key={section} className="list-section">
              <h2 className="section-title">{section}</h2>
              <ul className="items">
                {items.map((item) => {
                  const k = item.product.key;
                  const isCovered = item.coveredByPantry;
                  const isGot = got.has(k) && !isCovered;
                  const inPantry = netting.pantry.get(k)?.amount ?? 0;
                  const recipes = [...new Set(item.uses.map((u) => u.recipeId))].map((id) => catalog.recipes.get(id)!);
                  const row = comparison.byProduct.get(k);
                  const otherCost = other === "checkers" ? row?.checkers : row?.woolworths;
                  const cheaperElsewhere = otherCost != null && item.cost != null && otherCost < item.cost - 0.005;
                  return (
                    <li key={k} className={`item${isCovered ? " is-covered" : ""}${isGot ? " is-got" : ""}`}>
                      <label className="check">
                        <input id={`got-${k}`} type="checkbox" checked={isGot} disabled={isCovered} onChange={() => toggleGot(k)} />
                        <span className="sr-only">In trolley</span>
                      </label>
                      <div className="item-main">
                        <span className="item-name">
                          {item.offer.name}
                          {item.offer.promo && <span className="flag flag-promo">Promo</span>}
                          {item.offer.fallback && <span className="flag flag-warn">Woolworths item</span>}
                        </span>
                        <span className="item-sub">
                          {isCovered ? (
                            <>
                              Need {qty(item.qty, item.product.unit)} · covered by your Pantry ({qty(inPantry, item.product.unit)} there)
                            </>
                          ) : (
                            <>
                              {item.fromPantry > 0
                                ? `Need ${qty(item.qty, item.product.unit)}, ${qty(item.fromPantry, item.product.unit)} from your Pantry · buy ${qty(item.toBuy, item.product.unit)}`
                                : `Need ${qty(item.qty, item.product.unit)}`}
                              {item.offer.packSize && item.offer.packSize !== 1
                                ? ` · ${item.packs} × ${packLabel(item.offer.packSize, item.product.unit)}`
                                : ""}{" "}
                              · {rand(item.offer.price)} each
                            </>
                          )}
                        </span>
                        <span className="item-for">
                          For{" "}
                          {recipes.map((r, i) => (
                            <span key={r.id}>
                              {i > 0 && ", "}
                              <button className="text-link" onClick={() => open.recipe(r.id)}>
                                {r.name}
                              </button>
                            </span>
                          ))}
                        </span>
                      </div>
                      <div className="item-end">
                        <span className="item-cost num">{isCovered ? "In Pantry" : rand(item.cost)}</span>
                        {!isCovered && (
                          <span className={`item-other num${cheaperElsewhere ? " is-cheaper" : ""}`}>
                            {STORE_NAMES[other]} {otherCost != null ? rand(otherCost) : "–"}
                          </span>
                        )}
                        {(item.fromPantry > 0 || item.buyAnyway) && (
                          <button className={`anyway-btn${item.buyAnyway ? " active" : ""}`} onClick={() => toggleBuyAnyway(k)} aria-pressed={item.buyAnyway}>
                            Buy anyway
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}

          <div className="list-section">
            <h2 className="section-title">Extras</h2>
            <ul className="items">
              {wl.extras.map((x) => (
                <li key={x.id} className={`item${got.has(x.id) ? " is-got" : ""}`}>
                  <label className="check">
                    <input id={`got-${x.id}`} type="checkbox" checked={got.has(x.id)} onChange={() => toggleGot(x.id)} />
                    <span className="sr-only">In trolley</span>
                  </label>
                  <div className="item-main">
                    <span className="item-name">{x.text}</span>
                  </div>
                  <div className="item-end">
                    <span className="item-cost num">{x.price != null ? rand(x.price) : ""}</span>
                    <button
                      className="icon-btn"
                      aria-label={`Remove ${x.text}`}
                      onClick={() => actions.updateList(week, (l) => ({
                        ...l,
                        extras: l.extras.filter((e) => e.id !== x.id),
                        got: l.got.filter((key) => key !== x.id),
                      }))}
                    >
                      <Icon name="close" size={16} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            {extraForm}
          </div>

        </div>
        )}
      </div>

      <LooseSection title="Check the pantry" hint="Basics the recipes don't cost, like salt and pepper." items={list.basics} open={open} />
      {unpriced.map((section) => <LooseSection key={section.title} {...section} open={open} warn />)}

      {showText && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setShowText(null)}>
          <div className="modal" role="dialog" aria-modal="true">
            <header className="modal-head">
              <h2>Copy your list</h2>
              <button className="icon-btn" onClick={() => setShowText(null)} aria-label="Close">
                <Icon name="close" />
              </button>
            </header>
            <div className="modal-body">
              <p className="hint">Copying isn't allowed here, so select the text below and copy it.</p>
              <textarea id="list-text" className="input copy-area" readOnly value={showText} onFocus={(e) => e.target.select()} />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

/** Aisles take the block colours in turn, so neighbouring blocks never match. */
const SECTION_COLOURS = ["var(--lime)", "var(--pink)", "var(--sky)", "var(--sand)"];

function looseLabel(item: LooseItem): string {
  return item.note && item.note.length < 30 ? item.note : item.text;
}

function uniqueTexts(items: LooseItem[]): string[] {
  return [...new Set(items.map(looseLabel))];
}

function LooseSection({ title, hint, items, open, warn }: { title: string; hint: string; items: LooseItem[]; open: Open; warn?: boolean }) {
  const { catalog } = useApp();
  if (!items.length) return null;
  const grouped = new Map<string, Set<string>>();
  for (const i of items) {
    const label = looseLabel(i);
    const set = grouped.get(label) ?? new Set();
    set.add(i.recipeId);
    grouped.set(label, set);
  }
  return (
    <div className={`list-section loose${warn ? " loose-warn" : ""}`}>
      <h2 className="section-title">{title}</h2>
      <p className="hint">{hint}</p>
      <ul className="loose-list">
        {[...grouped.entries()].map(([label, ids]) => (
          <li key={label}>
            <span>{label}</span>
            <span className="muted">
              {[...ids].map((id, i) => (
                <span key={id}>
                  {i > 0 && ", "}
                  <button className="text-link" onClick={() => open.recipe(id)}>
                    {catalog.recipes.get(id)?.name}
                  </button>
                </span>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

type Entry = { id: string; date: string; recipeId: string };

/**
 * Shopping on laptop: the total and progress in an olive block, then each shop section as a colour
 * block of rows that show the pack, the days it's for and the price. Tapping a row ticks it Got.
 */
function ShoppingBoard({
  sections,
  got,
  entries,
  estimate,
  remaining,
  inTrolley,
  weekTitle,
  extras,
  extraCost,
  extraForm,
  onToggle,
}: {
  sections: [string, ShoppingItem[]][];
  got: Set<string>;
  entries: Entry[];
  estimate: number | null;
  remaining: number;
  inTrolley: number;
  weekTitle: string;
  extras: { id: string; text: string; price: number | null }[];
  extraCost: number | null;
  extraForm: ReactNode;
  onToggle: (key: string) => void;
}) {
  const daysFor = (item: ShoppingItem) => {
    const ids = new Set(item.uses.map((u) => u.recipeId));
    const dates = [...new Set(entries.filter((e) => ids.has(e.recipeId)).map((e) => e.date))].sort();
    if (dates.length === 0) return "";
    if (dates.length === 7) return "all week";
    return `for ${dates.map((d) => dayName(d)).join(", ")}`;
  };
  // Put each section in the shorter column; the left column's rows sit two to a line.
  const left: [string, ShoppingItem[]][] = [];
  const right: [string, ShoppingItem[]][] = [];
  let lh = 3;
  let rh = 0;
  for (const sec of [...sections].sort((a, b) => b[1].length - a[1].length)) {
    const asLeft = lh + 1.2 + Math.ceil(sec[1].length / 2);
    const asRight = rh + 1.2 + sec[1].length;
    if (asLeft <= asRight) {
      left.push(sec);
      lh = asLeft;
    } else {
      right.push(sec);
      rh = asRight;
    }
  }
  const total = remaining + inTrolley;
  const aisle = ([section, items]: [string, ShoppingItem[]], colour: string, twoUp: boolean) => {
    const cost = items.reduce<number | null>((sum, item) => (sum == null || item.cost == null ? null : sum + item.cost), 0);
    return (
      <section key={section} className={`sh-block${twoUp ? " two-up" : ""}`} style={{ background: colour }} aria-label={section}>
        <div className="sh-block-head">
          <h2>{section}</h2>
          <span className="num">{randTotal(cost)}</span>
        </div>
        <ul className="sh-rows">
          {items.map((item) => {
            const k = item.product.key;
            const isCovered = item.coveredByPantry;
            const isGot = got.has(k) && !isCovered;
            const pack = item.offer.packSize ? packLabel(item.offer.packSize, item.product.unit) : "";
            const sub = [item.packs != null && item.packs > 1 ? `${item.packs} × ${pack}` : pack, daysFor(item)].filter(Boolean).join(", ");
            return (
              <li key={k}>
                <button
                  className={`sh-row${isGot ? " is-got" : ""}${isCovered ? " is-covered" : ""}`}
                  aria-pressed={isCovered ? undefined : isGot}
                  disabled={isCovered}
                  onClick={() => onToggle(k)}
                  title={isCovered ? "Covered by your Pantry" : isGot ? "Got: click to untick" : "Click when it's in the trolley"}
                >
                  <span className="sh-row-mark" aria-hidden="true">
                    {isGot ? <Icon name="check" size={20} /> : item.offer.name.trim().charAt(0).toUpperCase()}
                  </span>
                  <span className="sh-row-text">
                    <span className="sh-row-name">{item.offer.name}</span>
                    <span className="sh-row-sub">{sub}</span>
                  </span>
                  <span className="sh-row-price num">{isCovered ? "In Pantry" : rand(item.cost)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    );
  };
  return (
    <div className="sh-board">
      <div className="sh-col sh-col-main">
        <div className="sh-progress cb-olive">
          <span className="sh-progress-total num">{randTotal(estimate)}</span>
          <div className="sh-progress-text">
            <p>
              {remaining === 0 ? "All ticked off" : `${remaining} to go`}, {inTrolley} in the trolley
              <br />
              From your plan, {weekTitle}
            </p>
            <div
              className="sh-progress-bar"
              role="progressbar"
              aria-label="In the trolley"
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={inTrolley}
            >
              <span style={{ width: `${total ? (inTrolley / total) * 100 : 0}%` }} />
            </div>
          </div>
        </div>
        {left.map((sec, i) => aisle(sec, SECTION_COLOURS[i % SECTION_COLOURS.length], true))}
      </div>
      <div className="sh-col">
        {right.map((sec, i) => aisle(sec, SECTION_COLOURS[(i + 1) % SECTION_COLOURS.length], false))}
        <section className="sh-block" style={{ background: SECTION_COLOURS[(right.length + 1) % SECTION_COLOURS.length] }} aria-label="Extras">
          <div className="sh-block-head">
            <h2>Extras</h2>
            {extras.length > 0 && <span className="num">{randTotal(extraCost)}</span>}
          </div>
          {extras.length > 0 && (
            <ul className="sh-rows">
              {extras.map((x) => (
                <li key={x.id}>
                  <button className={`sh-row${got.has(x.id) ? " is-got" : ""}`} aria-pressed={got.has(x.id)} onClick={() => onToggle(x.id)}>
                    <span className="sh-row-mark" aria-hidden="true">
                      {got.has(x.id) ? <Icon name="check" size={20} /> : x.text.trim().charAt(0).toUpperCase()}
                    </span>
                    <span className="sh-row-text">
                      <span className="sh-row-name">{x.text}</span>
                    </span>
                    <span className="sh-row-price num">{x.price != null ? rand(x.price) : ""}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {extraForm}
        </section>
      </div>
    </div>
  );
}
