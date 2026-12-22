import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import type { Open } from "../App";
import { basketTotals, compareStores, offerFor, onPromotion, priceOf, STORE_NAMES } from "../lib/costing";
import { parseCsv, toCsv } from "../lib/csv";
import { addDays, today } from "../lib/dates";
import { ingredientDrawingFor } from "../lib/drawings";
import { packLabel, rand, randTotal, shortDate, slugify } from "../lib/format";
import { weekNetting } from "../lib/kitchen";
import { cheaperAt, priceWeek, type Cheaper } from "../lib/prices";
import { priceChecked, validProduct } from "../lib/validation";
import { saveFile } from "../lib/storage";
import { editState, emptyList, seed, seedProductKeys, useApp } from "../lib/store";
import { LAPTOP, useMedia } from "../lib/useMedia";
import type { Nutrition, Product, StoreId, StoreOffer } from "../types";
import { Button, Chip, DeleteButton, Empty, Letter, Row, RoundButton, Segmented } from "./blocks";
import { ConfirmButton, Icon, Modal, NumberField } from "./ui";
import { HeldPricesBlock, PriceCheck, useHeldPrices } from "./HeldPrices";

type Filter = "week" | "all" | "promo" | "mine" | "unused" | "planned" | "cheaper" | "nomatch";

export function unitPrice(p: Product, price: number | null): string {
  if (price == null || !p.packSize) return "–";
  const per = price / p.packSize;
  if (p.unit === "g") return `${rand(per * 1000)}/kg`;
  if (p.unit === "ml") return `${rand(per * 1000)}/L`;
  return `${rand(per)}/${p.unit}`;
}

/** Checkers price per Woolworths pack-unit minus Woolworths', or null when there's nothing to compare. */
export function checkersSaving(p: Product, basis: "today" | "regular"): number | null {
  const w = offerFor(p, "woolworths", basis);
  const c = offerFor(p, "checkers", basis);
  if (c.fallback || w.price == null || c.price == null || !w.packSize || !c.packSize) return null;
  return w.price / w.packSize - c.price / c.packSize;
}

/** Checkers price for the same amount as the Woolworths pack, or null with no real match. */
function checkersForPack(p: Product, basis: "today" | "regular"): number | null {
  const w = offerFor(p, "woolworths", basis);
  const c = offerFor(p, "checkers", basis);
  if (c.fallback || c.price == null || !c.packSize || !w.packSize) return null;
  return (c.price / c.packSize) * w.packSize;
}

/** A product's round picture: its ingredient drawing, or its first letter. */
export function ProductPicture({ name }: { name: string }) {
  const drawing = ingredientDrawingFor(name);
  return drawing ? (
    <span className="pr-pic">
      <img src={drawing} alt="" loading="lazy" />
    </span>
  ) : (
    <Letter text={name} />
  );
}

export function PricesView({ open }: { open: Open }) {
  const { catalog, data, actions, canEditBook } = useApp();
  const wide = useMedia(LAPTOP);
  const [q, setQ] = useState("");
  const [section, setSection] = useState("All");
  const [more, setMore] = useState(false);
  const [editing, setEditing] = useState<Product | "new" | null>(null);
  const [checking, setChecking] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const heldPrices = useHeldPrices(open.notify);
  const closeCheck = useCallback(() => setChecking(false), []);

  // The week the top block compares, and its shopping list at both stores.
  const { monday: week, next } = priceWeek(today());
  const weekName = next ? "next week" : "this week";
  const end = addDays(week, 6);
  const entries = useMemo(
    () => data.plan.filter((e) => e.date >= week && e.date <= end && catalog.recipes.has(e.recipeId)),
    [data.plan, week, end, catalog],
  );
  const wl = data.lists[week] ?? emptyList();
  const netting = useMemo(() => weekNetting(data.pantry, week, wl), [data.pantry, week, wl]);
  const comparison = useMemo(() => compareStores(entries, catalog, netting), [entries, catalog, netting]);
  const totals = basketTotals(comparison, wl.extras);
  const inWeek = useMemo(
    () => new Set(comparison.woolworths.items.filter((i) => !i.coveredByPantry).map((i) => i.product.key)),
    [comparison],
  );
  const [filter, setFilter] = useState<Filter>(() => (inWeek.size ? "week" : "all"));

  const usage = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const r of catalog.recipeList)
      for (const l of r.lines)
        if (l.productKey) {
          const s = m.get(l.productKey) ?? new Set();
          s.add(r.id);
          m.set(l.productKey, s);
        }
    return m;
  }, [catalog]);

  const planned = useMemo(() => {
    const t = today();
    const ids = new Set(data.plan.filter((e) => e.date >= t).map((e) => e.recipeId));
    const keys = new Set<string>();
    for (const [key, recipes] of usage) for (const id of recipes) if (ids.has(id)) keys.add(key);
    return keys;
  }, [data.plan, usage]);

  const sections = useMemo(() => [...new Set(catalog.productList.map((p) => p.section))].sort(), [catalog]);
  const edited = Object.keys(data.productEdits).length;

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return catalog.productList
      .filter((p) => {
        if (section !== "All" && p.section !== section) return false;
        if (filter === "week" && !inWeek.has(p.key)) return false;
        if (filter === "promo" && !onPromotion(p)) return false;
        if (filter === "mine" && !(p.key in data.productEdits)) return false;
        if (filter === "unused" && usage.has(p.key)) return false;
        if (filter === "planned" && !planned.has(p.key)) return false;
        if (filter === "cheaper" && !((checkersSaving(p, catalog.basis) ?? 0) > 1e-9)) return false;
        if (filter === "nomatch" && p.checkers && p.checkers.match !== "none") return false;
        return !needle || p.name.toLowerCase().includes(needle) || p.key.includes(needle);
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [catalog, q, section, filter, data.productEdits, usage, planned, inWeek]);

  const exportCsv = async () => {
    const rows = catalog.productList.map((p) => ({
      Key: p.key,
      Product: p.name,
      Section: p.section,
      "Pack size": p.packSize ?? "",
      Unit: p.unit,
      "Shelf price (R)": p.today ?? "",
      "Regular price (R)": p.regular ?? "",
      "Price checked": p.updated,
      Link: p.link,
      Note: p.note,
      "Checkers product": p.checkers?.name ?? "",
      "Checkers pack size": p.checkers?.packSize ?? "",
      "Checkers price (R)": p.checkers?.price ?? "",
      "Checkers regular (R)": p.checkers?.regular ?? "",
      "Checkers match": p.checkers?.match ?? "",
      "Checkers link": p.checkers?.link ?? "",
      "Checkers note": p.checkers?.note ?? "",
    }));
    const ok = await saveFile(`grocery-prices-${today()}.csv`, toCsv(rows), "text/csv");
    if (!ok) open.notify("Downloads aren't available here.");
  };

  const importCsv = async (file: File) => {
    let skipped = 0;
    const rows = parseCsv(await file.text(), () => { skipped++; });
    const num = (cell: string | undefined, currency = false) => {
      if (!cell?.trim()) return undefined;
      const value = currency ? cell.trim().replace(/^R\s*/i, "") : cell.trim();
      // Only a blank cell may take a default. Keep invalid values distinct
      // from missing prices, including a currency symbol without an amount.
      if (!/^(?:\d+|\d{1,3}(?:\s\d{3})+)(?:[.,]\d+)?$|^[.,]\d+$/.test(value)) return NaN;
      const amount = Number(value.replace(/\s/g, "").replace(",", "."));
      return Number.isFinite(amount) ? amount : NaN;
    };
    const numbers = (row: Record<string, string>) => ({
      shelf: num(row["Shelf price (R)"], true),
      today: num(row["Today's price (R)"], true),
      regular: num(row["Regular price (R)"], true),
      pack: num(row["Pack size"]),
      checkers: num(row["Checkers price (R)"], true),
      checkersRegular: num(row["Checkers regular (R)"], true),
      checkersPack: num(row["Checkers pack size"]),
    });
    let updated = 0;
    let added = 0;
    const date = today();
    const checkersFrom = (
      row: Record<string, string>, values: ReturnType<typeof numbers>, prev: StoreOffer | null | undefined,
    ): StoreOffer | null | undefined => {
      const columns = Object.keys(row).filter((column) => column.startsWith("Checkers "));
      if (!columns.length || (!prev && !columns.some(column => row[column]))) return prev;
      const name = row["Checkers product"]?.trim() ?? prev?.name ?? "";
      const match = (["same", "similar", "none"] as const).find((m) => m === row["Checkers match"]?.trim().toLowerCase());
      // A missing column leaves the value alone. A blank numeric cell clears it.
      const price = "Checkers price (R)" in row ? values.checkers ?? null : prev?.price ?? null;
      const next: StoreOffer = {
        name,
        packSize: "Checkers pack size" in row ? values.checkersPack ?? null : prev?.packSize ?? null,
        price,
        regular: "Checkers regular (R)" in row ? values.checkersRegular ?? null : prev?.regular ?? null,
        link: row["Checkers link"] ?? prev?.link ?? "",
        match: match ?? prev?.match ?? (price == null ? "none" : "similar"),
        note: row["Checkers note"] ?? prev?.note ?? "",
        updated: prev?.updated ?? date,
      };
      if (prev && prev.price === next.price && prev.regular === next.regular && prev.packSize === next.packSize) return { ...next, updated: prev.updated };
      return { ...next, updated: date };
    };
    for (const row of rows) {
      const key = row["Key"] || (row["Product"] ? slugify(row["Product"]).replace(/-/g, "_") : "");
      const checked = priceChecked(row["Price checked"] || date);
      const values = numbers(row);
      if (!key || !checked || Object.values(values).some(Number.isNaN)) {
        skipped++;
        continue;
      }
      const existing = catalog.products.get(key);
      // Recipes and pantry history store quantities in the original unit.
      // Reject the entire row, including a pack size supplied in a different unit.
      if ((existing && row.Unit && row.Unit !== existing.unit) ||
          (row["Checkers match"] && !/^(same|similar|none)$/i.test(row["Checkers match"]))) {
        skipped++;
        continue;
      }
      const todayPrice = "Shelf price (R)" in row ? values.shelf : values.today;
      const regular = values.regular;
      let next: Product;
      if (existing) {
        next = {
          ...existing,
          name: row["Product"] || existing.name,
          section: row["Section"] || existing.section,
          packSize: "Pack size" in row ? values.pack ?? null : existing.packSize,
          today: "Shelf price (R)" in row || "Today's price (R)" in row ? todayPrice ?? null : existing.today,
          regular: "Regular price (R)" in row ? regular ?? null : existing.regular,
          link: row["Link"] ?? existing.link,
          note: row["Note"] ?? existing.note,
          checkers: checkersFrom(row, values, existing.checkers),
        };
        const priceChanged = next.today !== existing.today || next.regular !== existing.regular;
        if (priceChanged || row["Price checked"]) next.updated = checked;
        if (JSON.stringify(next) === JSON.stringify(existing)) continue;
      } else if (row["Product"]) {
        next = {
          key,
          name: row["Product"],
          section: row["Section"] || "Pantry",
          packSize: values.pack ?? 1,
          unit: row["Unit"] || "ea",
          today: todayPrice ?? null,
          regular: regular ?? todayPrice ?? null,
          link: row["Link"] ?? "",
          note: row["Note"] ?? "",
          updated: checked,
          checkers: checkersFrom(row, values, null),
        };
      } else {
        skipped++;
        continue;
      }
      if (!validProduct(next, key)) {
        skipped++;
        continue;
      }
      actions.saveProduct(next);
      if (existing) updated++;
      else added++;
    }
    open.notify(`Updated ${updated} product${updated === 1 ? "" : "s"}, added ${added}${skipped ? `, skipped ${skipped} row${skipped === 1 ? "" : "s"}` : ""}.`);
  };


  const store: StoreId = catalog.store ?? "woolworths";
  const other: StoreId = store === "checkers" ? "woolworths" : "checkers";
  const editProduct = canEditBook ? (p: Product) => setEditing(p) : undefined;

  const fileInput = (
    <input
      ref={fileRef}
      id="price-import"
      type="file"
      accept=".csv,text/csv"
      hidden
      onChange={(e) => {
        const f = e.target.files?.[0];
        if (f) importCsv(f);
        e.target.value = "";
      }}
    />
  );
  const download = (
    <Button kind="quiet" className="pr-file-btn" onClick={exportCsv}>
      <Icon name="download" /> Download prices
    </Button>
  );
  const upload = canEditBook && (
    <Button kind="quiet" className="pr-file-btn" onClick={() => fileRef.current?.click()}>
      <Icon name="upload" /> Upload prices
    </Button>
  );

  const answer = entries.length === 0 ? (
    <Empty
      title={`Nothing planned for ${weekName} yet`}
      colour="sky"
      action={
        <Button kind="in-block" onClick={() => open.addToPlan(null, week < today() ? today() : week)}>
          Plan a meal
        </Button>
      }
    >
      Plan a meal and this shows what {weekName} costs at Woolworths and at Checkers.
    </Empty>
  ) : (
    <StoreAnswer comparison={comparison} totals={totals} store={store} other={other} weekName={weekName} unpricedExtras={wl.extras.some((x) => x.price == null)} />
  );

  const cheaperCheckers = cheaperAt(comparison, "checkers");
  const cheaperWoolworths = cheaperAt(comparison, "woolworths");

  const settings = (
    <section className="cb-block pr-settings" aria-label="Price settings">
      <h2 className="cb-block-title">Which prices should we use?</h2>
      <Segmented
        label="Price basis"
        options={[
          { id: "today", label: "On the shelf" },
          { id: "regular", label: "Without promotions" },
        ]}
        value={catalog.basis}
        onChange={(b) => actions.setPriceBasis(b)}
      />
      <p className="pr-note">
        Woolworths prices from {shortDate(seed.pricesCaptured)}
        {seed.checkersCaptured && <>, Checkers from {shortDate(seed.checkersCaptured)}</>}
        {edited > 0 && <>. {edited} changed here since</>}.{" "}
        {!canEditBook && "Only people who can edit change prices."}
      </p>
      {canEditBook && (
        <p className="pr-note">
          In a CSV, omit columns to keep their values. Blank price or pack size cells clear those values.
          Rows that change an existing product’s unit are skipped.
        </p>
      )}
      {!wide && (
        <div className="pr-file">
          {download}
          {upload}
        </div>
      )}
    </section>
  );

  const chips: [Filter, string][] = [
    ...(inWeek.size ? [["week", next ? "Next week" : "This week"] as [Filter, string]] : []),
    ["all", "Everything"],
    ["promo", "On promotion"],
    ["cheaper", "Cheaper at Checkers"],
  ];
  const moreChips: [Filter, string][] = [
    ["planned", "In upcoming meals"],
    ["mine", "Changed by me"],
    ["unused", "Not in any recipe"],
    ["nomatch", "No Checkers match"],
  ];

  return (
    <section className="view pr">
      <div className="pr-head">
        <h1>Prices</h1>
        {fileInput}
        {wide ? (
          <div className="pr-head-buttons">
            {download}
            {upload}
            {canEditBook && (
              <Button kind="main" onClick={() => setEditing("new")}>
                <Icon name="plus" /> Add a product
              </Button>
            )}
          </div>
        ) : (
          canEditBook && <RoundButton icon="plus" label="Add a product" onClick={() => setEditing("new")} />
        )}
      </div>

      <div className="pr-top">
        {answer}
        {!wide && <HeldPricesBlock count={heldPrices.held.length} onOpen={() => setChecking(true)} />}
        {cheaperCheckers.length > 0 && <CheaperList title="Cheaper at Checkers" colour="cb-lime" rows={cheaperCheckers} onOpen={editProduct} />}
        {cheaperWoolworths.length > 0 && <CheaperList title="Cheaper at Woolworths" colour="cb-pink" rows={cheaperWoolworths} onOpen={editProduct} />}
      </div>
      {wide ? (
        <div className={`pr-mid${heldPrices.held.length ? "" : " is-one"}`}>
          <HeldPricesBlock count={heldPrices.held.length} onOpen={() => setChecking(true)} />
          {settings}
        </div>
      ) : null}

      <section className="pr-all" aria-labelledby="pr-all-title">
        <div className="pr-all-head">
          <h2 id="pr-all-title" className="pr-all-title">
            All {catalog.productList.length} products
          </h2>
          <label className="pr-search">
            <Icon name="search" />
            <input id="price-search" type="search" placeholder="Find a product" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <div className="pr-chips" role="group" aria-label="Show">
            {chips.map(([id, label]) => (
              <Chip key={id} chosen={filter === id} onClick={() => setFilter(id)}>
                {label}
              </Chip>
            ))}
            <Chip chosen={more} aria-expanded={more} onClick={() => setMore((m) => !m)}>
              More
            </Chip>
          </div>
          {more && (
            <div className="pr-more">
              <label className="pr-section">
                <span>Shop section</span>
                <select id="price-section" className="input" value={section} onChange={(e) => setSection(e.target.value)}>
                  <option>All</option>
                  {sections.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
              <div className="pr-chips" role="group" aria-label="More filters">
                {moreChips.map(([id, label]) => (
                  <Chip key={id} chosen={filter === id} onClick={() => setFilter(filter === id ? "all" : id)}>
                    {label}
                  </Chip>
                ))}
              </div>
            </div>
          )}
        </div>
        {shown.length === 0 ? (
          <p className="pr-none">No products match.</p>
        ) : wide ? (
          <ProductTable products={shown} onOpen={editProduct} usage={usage} />
        ) : (
          <ul className="pr-list">
            {shown.map((p) => (
              <li key={p.key}>
                <ProductRow product={p} onOpen={editProduct} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {!wide && settings}

      {checking && <PriceCheck {...heldPrices} onClose={closeCheck} />}
      {editing && (
        <ProductEditor
          product={editing === "new" ? null : editing}
          usedIn={editing === "new" ? 0 : (usage.get(editing.key)?.size ?? 0)}
          onClose={() => setEditing(null)}
          notify={open.notify}
        />
      )}
    </section>
  );
}

/** "3 packs of 600 g", or just "200 ml" for one pack. */
function packsLabel(packs: number | null, size: number | null, unit: string): string {
  const pack = packLabel(size, unit);
  return packs && packs > 1 ? `${packs} packs of ${pack}` : "1 pack";
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The answer: which store is cheaper for the week, with a bar for each way to shop. */
function StoreAnswer({
  comparison,
  totals,
  store,
  other,
  weekName,
  unpricedExtras,
}: {
  comparison: ReturnType<typeof compareStores>;
  totals: ReturnType<typeof basketTotals>;
  store: StoreId;
  other: StoreId;
  weekName: string;
  unpricedExtras: boolean;
}) {
  const mine = totals[store];
  const theirs = totals[other];
  let headline: string;
  if (mine != null && theirs != null) {
    const diff = theirs - mine;
    headline =
      Math.abs(diff) < 1
        ? `Both shops cost about the same for ${weekName}`
        : `${STORE_NAMES[diff < 0 ? other : store]} is ${randTotal(Math.abs(diff))} cheaper for ${weekName}`;
  } else if (mine != null) headline = `${cap(weekName)} costs ${randTotal(mine)} at ${STORE_NAMES[store]}`;
  else if (theirs != null) headline = `${cap(weekName)} costs ${randTotal(theirs)} at ${STORE_NAMES[other]}`;
  else headline = `Some prices for ${weekName} are missing`;

  const both = comparison.byProduct.size;
  const showSplit = totals.split != null && comparison.splitCheckers > 0 && comparison.splitCheckers < both;
  const bars: { label: string; value: number | null; store?: StoreId }[] = [
    { label: `${STORE_NAMES[store]}, your store`, value: mine, store },
    { label: STORE_NAMES[other], value: theirs, store: other },
    ...(showSplit ? [{ label: "Best of both, two trips", value: totals.split }] : []),
  ];
  const max = Math.max(...bars.map((b) => b.value ?? 0), 1);
  const missing = (["woolworths", "checkers"] as const).filter((s) => totals[s] == null);
  const noMatch = comparison.checkers.fallbacks;

  return (
    <section className="cb-block cb-sky pr-answer" aria-label="Which shop is cheaper">
      <h2 className="pr-answer-title">{headline}</h2>
      <ul className="pr-bars">
        {bars.map((b) => (
          <li key={b.label}>
            <span className="pr-bar-label">
              <span>{b.label}</span>
              <strong className="num">{b.value != null ? randTotal(b.value) : "Not known"}</strong>
            </span>
            {b.value != null && (
              <span className="pr-bar" aria-hidden="true">
                <span style={{ width: `${Math.max(4, (b.value / max) * 100)}%` }} />
              </span>
            )}
          </li>
        ))}
      </ul>
      {(noMatch > 0 || missing.length > 0) && (
        <p className="pr-note">
          {noMatch > 0 &&
            `${noMatch} thing${noMatch === 1 ? " has" : "s have"} no Checkers match, so ${noMatch === 1 ? "it counts" : "they count"} at the Woolworths price. `}
          {missing.length > 0 &&
            `${missing.length === 2 ? "Both shops are" : `${STORE_NAMES[missing[0]]} is`} missing ${unpricedExtras ? "a price for an extra or a product" : "some prices"}, so there’s no full total${missing.length === 2 ? "" : " there"} yet.`}
        </p>
      )}
    </section>
  );
}

function CheaperList({ title, colour, rows, onOpen }: { title: string; colour: string; rows: Cheaper[]; onOpen?: (p: Product) => void }) {
  return (
    <section className={`cb-block ${colour} pr-cheaper`} aria-label={title}>
      <h2 className="cb-block-title">{title}</h2>
      <ul>
        {rows.map(({ item, dearer, cheaper, saving }) => (
          <li key={item.product.key}>
            <Row
              picture={<ProductPicture name={item.product.name} />}
              name={item.product.name}
              facts={packsLabel(item.packs, item.offer.packSize, item.product.unit)}
              end={
                <span className="pr-saving">
                  <strong>{randTotal(saving)} less</strong>
                  <span>
                    {randTotal(dearer)} → {randTotal(cheaper)}
                  </span>
                </span>
              }
              onClick={onOpen ? () => onOpen(item.product) : undefined}
              label={onOpen ? `Change ${item.product.name}` : undefined}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

function promoFact(p: Product): string | null {
  return onPromotion(p) && p.regular != null ? `On promotion, usually ${rand(p.regular)}` : null;
}

function checkersCell(p: Product, basis: "today" | "regular"): ReactNode {
  const c = offerFor(p, "checkers", basis);
  if (c.fallback) return <span className="pr-nomatch">{p.checkers ? "No match" : "–"}</span>;
  return rand(c.price);
}

function ProductRow({ product: p, onOpen }: { product: Product; onOpen?: (p: Product) => void }) {
  const { catalog } = useApp();
  const c = offerFor(p, "checkers", catalog.basis);
  const w = priceOf(p, catalog.basis);
  return (
    <Row
      picture={<ProductPicture name={p.name} />}
      name={p.name}
      facts={promoFact(p) ?? p.section}
      end={
        <span className="pr-pair">
          <span>
            <small>Woolworths</small>
            <strong className="num">{rand(w)}</strong>
            <small>{packLabel(p.packSize, p.unit)}</small>
            <small>{unitPrice(p, w)}</small>
          </span>
          <span>
            <small>Checkers</small>
            <strong className="num">{checkersCell(p, catalog.basis)}</strong>
            {!c.fallback && <>
              <small>{packLabel(c.packSize, p.unit)}</small>
              <small>{unitPrice({ ...p, packSize: c.packSize }, c.price)}</small>
            </>}
          </span>
        </span>
      }
      onClick={onOpen ? () => onOpen(p) : undefined}
      label={onOpen ? `Change ${p.name}` : undefined}
    />
  );
}

function ProductTable({ products, onOpen, usage }: { products: Product[]; onOpen?: (p: Product) => void; usage: Map<string, Set<string>> }) {
  const { catalog, data } = useApp();
  return (
    <table className="pr-table">
      <thead>
        <tr>
          <th scope="col">Product</th>
          <th scope="col">Pack</th>
          <th scope="col" className="num">
            Woolworths
          </th>
          <th scope="col" className="num">
            Checkers for same size
          </th>
          <th scope="col">Difference</th>
          <th scope="col">
            <span className="sr-only">Change</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {products.map((p) => {
          const w = priceOf(p, catalog.basis);
          const c = checkersForPack(p, catalog.basis);
          const offer = offerFor(p, "checkers", catalog.basis);
          const diff = w != null && c != null ? Math.round(w * 100) - Math.round(c * 100) : null;
          const state = editState(data.productEdits, seedProductKeys, p.key);
          const used = usage.get(p.key)?.size ?? 0;
          const facts = [promoFact(p), state === "new" ? "Added by you" : state === "edited" ? "Changed by you" : null, used ? null : "Not in any recipe"].filter(Boolean);
          return (
            <tr key={p.key}>
              <td>
                <span className="pr-cell-name">
                  <span className="cb-row-pic">
                    <ProductPicture name={p.name} />
                  </span>
                  <span>
                    <strong>
                      {p.link ? (
                        <a href={p.link} target="_blank" rel="noreferrer" title="Open on woolworths.co.za">
                          {p.name}
                        </a>
                      ) : (
                        p.name
                      )}
                    </strong>
                    {facts.length > 0 && <small>{facts.join(". ")}</small>}
                  </span>
                </span>
              </td>
              <td>{packLabel(p.packSize, p.unit)}</td>
              <td className="num">
                <strong>{rand(w)}</strong>
              </td>
              <td className="num">
                <strong>{offer.fallback ? checkersCell(p, catalog.basis) : rand(c)}</strong>
                {!offer.fallback && offer.price != null && (c == null || offer.packSize !== p.packSize) && (
                  <div><small>{rand(offer.price)} for {packLabel(offer.packSize, p.unit) || "unknown size"}</small></div>
                )}
              </td>
              <td>{diff == null ? "–" : diff === 0 ? "Same price" : `${rand(Math.abs(diff) / 100)} less at ${diff > 0 ? "Checkers" : "Woolworths"}`}</td>
              <td className="pr-change">
                {onOpen && (
                  <button type="button" className="pr-change-btn" onClick={() => onOpen(p)} aria-label={`Change ${p.name}`}>
                    Change
                  </button>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const NUTRIENTS: [keyof Nutrition, string][] = [
  ["kcal", "Energy (kcal)"],
  ["protein", "Protein (g)"],
  ["carbs", "Carbs (g)"],
  ["fat", "Fat (g)"],
  ["fibre", "Fibre (g)"],
];
const EMPTY_NUTRITION: Nutrition = { kcal: 0, protein: 0, carbs: 0, fat: 0, fibre: 0 };

const UNITS = ["g", "ml", "ea", "punnet", "bunch", "clove", "slice", "stick", "nest"];

export function ProductEditor({
  product,
  usedIn,
  onClose,
  notify,
  onCreated,
}: {
  product: Product | null;
  usedIn: number;
  onClose: () => void;
  notify: (m: string) => void;
  onCreated?: (p: Product) => void;
}) {
  const { catalog, data, actions } = useApp();
  const isNew = !product;
  const [draft, setDraft] = useState<Product>(
    product ?? { key: "", name: "", today: null, regular: null, packSize: null, unit: "g", note: "", link: "", section: "Pantry", updated: today() },
  );
  const [error, setError] = useState("");
  const [showNutrition, setShowNutrition] = useState(false);
  const sections = [...new Set(catalog.productList.map((p) => p.section))].sort();
  const set = (patch: Partial<Product>) => setDraft((d) => ({ ...d, ...patch }));
  const blankOffer: StoreOffer = { name: "", packSize: null, price: null, regular: null, link: "", match: "similar", note: "", updated: today() };
  const setC = (patch: Partial<StoreOffer>) => setDraft((d) => ({ ...d, checkers: { ...(d.checkers ?? blankOffer), ...patch } }));
  const cOffer = draft.checkers ?? null;
  const state = product ? editState(data.productEdits, seedProductKeys, product.key) : null;

  const save = () => {
    const name = draft.name.trim();
    if (!name) return setError("Give the product a name.");
    if (!draft.packSize || draft.packSize <= 0) return setError("Enter the pack size, e.g. 500 for a 500 g pack.");
    let key = draft.key;
    if (isNew) {
      const base = slugify(name).replace(/-/g, "_") || "product";
      key = base;
      let n = 2;
      while (catalog.products.has(key)) key = `${base}_${n++}`;
    }
    const priceChanged = !product || product.today !== draft.today || product.regular !== draft.regular;
    let checkers = draft.checkers ?? null;
    if (checkers && checkers.match !== "none") {
      if (!checkers.name.trim() && checkers.price == null) checkers = product?.checkers ?? null;
      else if (!checkers.packSize || checkers.packSize <= 0 || checkers.price == null)
        return setError(`Enter the Checkers pack size (in ${draft.unit}) and price, or choose "No equivalent".`);
    }
    if (checkers) {
      const was = product?.checkers;
      const cChanged = !was || was.price !== checkers.price || was.regular !== checkers.regular || was.packSize !== checkers.packSize;
      checkers = { ...checkers, name: checkers.name.trim(), updated: cChanged ? today() : checkers.updated };
    }
    const next: Product = {
      ...draft,
      key,
      name,
      regular: draft.regular ?? draft.today,
      updated: priceChanged ? today() : draft.updated,
      checkers,
    };
    if (!validProduct(next, key)) return setError("Check the product name, pack sizes and prices.");
    actions.saveProduct(next);
    notify(isNew ? `Added ${name}` : `Saved ${name}`);
    onCreated?.(next);
    onClose();
  };


  const checkedWhen = product ? (product.updated === today() ? "today" : shortDate(product.updated)) : null;
  const usedText = usedIn === 0 ? "Not in any recipe yet." : `In ${usedIn} recipe${usedIn === 1 ? "" : "s"}.`;
  const unitWord = draft.unit || "unit";
  const per = draft.unit === "ml" ? "ml" : "g";
  const nutritionOpen = showNutrition || !!draft.nutrition;
  const match = cOffer?.match ?? (isNew ? "similar" : "none");

  const money = (id: string, label: string, value: number | null | undefined, onCommit: (n: number | null) => void, placeholder?: string) => (
    <div className="cb-field">
      <label htmlFor={id}>{label}</label>
      <div className="cb-input">
        <span className="cb-unit pe-rand">R</span>
        <NumberField id={id} className="" value={value ?? null} onCommit={onCommit} placeholder={placeholder} />
      </div>
    </div>
  );
  const amount = (id: string, label: string, value: number | null | undefined, onCommit: (n: number | null) => void, placeholder?: string) => (
    <div className="cb-field">
      <label htmlFor={id}>{label}</label>
      <div className="cb-input">
        <NumberField id={id} className="" value={value ?? null} onCommit={onCommit} placeholder={placeholder} />
        <span className="cb-unit">{unitWord}</span>
      </div>
    </div>
  );
  const text = (id: string, label: string, value: string, onChange: (v: string) => void, extra?: { placeholder?: string; list?: string; autoFocus?: boolean }) => (
    <div className="cb-field">
      <label htmlFor={id}>{label}</label>
      <div className="cb-input">
        <input id={id} value={value} onChange={(e) => onChange(e.target.value)} {...extra} />
      </div>
    </div>
  );

  return (
    <Modal
      title={isNew ? "Add a product" : draft.name || "Change a product"}
      onClose={onClose}
      className="pm-page pe-page"
      labelledBy="pe-title"
      footer={
        <Button kind="main" onClick={save}>
          {isNew ? "Add product" : "Save"}
        </Button>
      }
    >
      <div className="pe-top">
        <RoundButton icon="back" label="Back without saving" onClick={onClose} />
      </div>
      <div className="pe-head">
        <span className="pe-pic">
          <ProductPicture name={draft.name || "?"} />
        </span>
        <div>
          <h1 className="pm-title" id="pe-title">
            {isNew ? "Add a product" : product!.name}
          </h1>
          {!isNew && (
            <p>
              {usedText} Price checked {checkedWhen}.
              {priceOf(draft, "today") != null && draft.packSize ? ` ${unitPrice(draft, draft.today)}.` : ""}
            </p>
          )}
        </div>
      </div>

      <div className="pe-grid">
        <section className="cb-block cb-sand pe-block" aria-labelledby="pe-woolworths">
          <h2 className="cb-block-title" id="pe-woolworths">
            At Woolworths
          </h2>
          <div className="pe-fields">
            <div className="pe-wide">
              {text("product-name", "What it’s called there", draft.name, (v) => set({ name: v }), {
                placeholder: "e.g. Plain South African Feta Cheese 100 g",
                autoFocus: isNew,
              })}
            </div>
            {money("product-today", "Price now", draft.today, (n) => set({ today: n }), "0.00")}
            {money("product-regular", "Without promotion", draft.regular, (n) => set({ regular: n }), "Same as now")}
            {amount("product-pack", "Pack size", draft.packSize, (n) => set({ packSize: n }), "500")}
            {text("product-section", "Shop section", draft.section, (v) => set({ section: v }), { list: "section-options" })}
            <datalist id="section-options">
              {sections.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
            <div className="pe-wide">
              {text("product-link", "Link to the page", draft.link, (v) => set({ link: v }), { placeholder: "https://www.woolworths.co.za/…" })}
            </div>
          </div>
        </section>

        <section className="cb-block cb-lime pe-block" aria-labelledby="pe-checkers">
          <h2 className="cb-block-title" id="pe-checkers">
            At Checkers
          </h2>
          <Segmented
            label="Is it sold at Checkers?"
            options={[
              { id: "same", label: "Same thing" },
              { id: "similar", label: "Close match" },
              { id: "none", label: "Not sold" },
            ]}
            value={match}
            onChange={(m) => setC({ match: m })}
          />
          {match !== "none" ? (
            <div className="pe-fields">
              <div className="pe-wide">
                {text("checkers-name", "What it’s called there", cOffer?.name ?? "", (v) => setC({ name: v }), { placeholder: "e.g. Fairview Feta 200 g" })}
              </div>
              {money("checkers-price", "Price now", cOffer?.price, (n) => setC({ price: n }), "0.00")}
              {amount("checkers-pack", "Pack size", cOffer?.packSize, (n) => setC({ packSize: n }), "500")}
              {money("checkers-regular", "Without promotion", cOffer?.regular, (n) => setC({ regular: n }), "If on promotion")}
              {text("checkers-link", "Link to the page", cOffer?.link ?? "", (v) => setC({ link: v }), { placeholder: "https://www.checkers.co.za/…" })}
            </div>
          ) : (
            <p>The comparison counts it at the Woolworths price.</p>
          )}
          {match !== "none" && (
            <p className="pe-hint">
              Pack size in {unitWord}, like the Woolworths pack: a 1 kg bag is 1000 when it’s measured in g.
            </p>
          )}
        </section>

        <section className="cb-block cb-sky pe-block" aria-labelledby="pe-nutrition">
          <div className="pe-block-head">
            <h2 className="cb-block-title" id="pe-nutrition">
              Nutrition per 100 {per}
            </h2>
            {!nutritionOpen && (
              <Button kind="quiet" className="pe-fill" onClick={() => setShowNutrition(true)}>
                Fill in
              </Button>
            )}
          </div>
          <p>
            Used to work out calories for {usedIn === 0 ? "the recipes" : `the ${usedIn === 1 ? "recipe" : `${usedIn} recipes`}`} that use this.
            {nutritionOpen && " Copy them from the pack’s label: type kJ or kcal and the other fills in."}
          </p>
          {nutritionOpen && (
            <div className="pe-fields pe-nutrition">
              <div className="cb-field">
                <label htmlFor="product-kj">Energy (kJ)</label>
                <div className="cb-input">
                  <NumberField
                    id="product-kj"
                    className=""
                    value={draft.nutrition ? Math.round(draft.nutrition.kcal * 4.184) : null}
                    onCommit={(n) => set({ nutrition: { ...(draft.nutrition ?? EMPTY_NUTRITION), kcal: Math.round(((n ?? 0) / 4.184) * 10) / 10 } })}
                    placeholder="0"
                  />
                </div>
              </div>
              {NUTRIENTS.map(([field, label]) => (
                <div className="cb-field" key={field}>
                  <label htmlFor={`product-${field}`}>{label}</label>
                  <div className="cb-input">
                    <NumberField
                      id={`product-${field}`}
                      className=""
                      value={draft.nutrition?.[field] ?? null}
                      onCommit={(n) => set({ nutrition: { ...(draft.nutrition ?? EMPTY_NUTRITION), [field]: n ?? 0 } })}
                      placeholder="0"
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <details className="cb-block pe-more" open={isNew || undefined}>
          <summary>
            <span className="cb-block-title">More details</span>
          </summary>
          <div className="pe-fields">
            <div className="cb-field">
              <label htmlFor="product-unit">Measured in</label>
              <div className="cb-input">
                <input id="product-unit" list={isNew ? "unit-options" : undefined} value={draft.unit}
                  readOnly={!isNew} onChange={isNew ? (e) => set({ unit: e.target.value.trim() }) : undefined} />
              </div>
              <datalist id="unit-options">
                {UNITS.map((u) => (
                  <option key={u} value={u} />
                ))}
              </datalist>
            </div>
            {draft.unit !== "g" && draft.unit !== "ml" && (
              <div className="cb-field">
                <label htmlFor="product-unit-grams">Weight of 1 {unitWord} (g)</label>
                <div className="cb-input">
                  <NumberField id="product-unit-grams" className="" value={draft.gramsPerUnit ?? null} onCommit={(n) => set({ gramsPerUnit: n })} placeholder="e.g. 50 for an egg" />
                </div>
              </div>
            )}
            <p className="pe-hint pe-wide">
              {isNew ? "Recipes use this unit. Enter 500 and g for 500 g, or 6 and ea for six eggs."
                : "Recipes and pantry quantities use this unit. Add a new product to use a different unit."}
            </p>
            <div className="pe-wide">
              {text("product-note", "Note", draft.note, (v) => set({ note: v }), { placeholder: "e.g. 1 onion taken as 150 g" })}
            </div>
            <div className="pe-wide">
              {text("checkers-note", "Checkers note", cOffer?.note ?? "", (v) => setC({ note: v }), { placeholder: "e.g. sold per kg, priced for 500 g" })}
            </div>
          </div>
        </details>
      </div>

      {error && (
        <p className="cb-error pe-error" role="alert">
          {error}
        </p>
      )}

      {!isNew && (
        <div className="pe-end">
          {state === "edited" && (
            <ConfirmButton
              className="cb-btn cb-btn-quiet"
              onConfirm={() => {
                actions.resetProduct(product!.key);
                notify("Put back the prices from the spreadsheet");
                onClose();
              }}
            >
              Undo my changes
            </ConfirmButton>
          )}
          {usedIn === 0 ? (
            <DeleteProduct
              onConfirm={() => {
                actions.deleteProduct(product!.key);
                notify(`Deleted ${product!.name}`);
                onClose();
              }}
            />
          ) : (
            <p className="pe-hint">
              It’s in {usedIn} recipe{usedIn === 1 ? "" : "s"}, so it can’t be deleted.
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}

function DeleteProduct({ onConfirm }: { onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  return (
    <DeleteButton onClick={() => (armed ? onConfirm() : setArmed(true))} onBlur={() => setArmed(false)}>
      {armed ? "Tap again to delete it" : "Delete this product"}
    </DeleteButton>
  );
}
