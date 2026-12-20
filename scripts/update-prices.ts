/**
 * Daily Price Check: reads each Product's public product page at Woolworths (and its matched
 * Checkers product, if any), then updates the shared catalogue in Supabase. A change of more than
 * 30% is held in `price_holds` for an Editor to accept on the Prices tab instead. See
 * src/lib/priceCheck.ts for the rules and docs/price-check.md for the setup.
 *
 *   SUPABASE_URL=… SUPABASE_SECRET_KEY=… node scripts/update-prices.ts
 *   DRY_RUN=1 … node scripts/update-prices.ts          # read pages, write nothing
 *   LIMIT=5 …                                          # only the first 5 Products (for a quick try)
 *
 * Runs on GitHub Actions (.github/workflows/price-check.yml). Reads one page at a time with a pause
 * between them, and only pages robots.txt allows (product pages).
 */
import { readFileSync, appendFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import type { Product } from "../src/types.ts";
import { decide, parseCheckers, parseWoolworths, priceLink, withPrice, type FoundPrice, type PriceStore } from "../src/lib/priceCheck.ts";

const { SUPABASE_URL, SUPABASE_SECRET_KEY, DRY_RUN, LIMIT, GITHUB_STEP_SUMMARY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
  console.error("Set SUPABASE_URL and SUPABASE_SECRET_KEY.");
  process.exit(2);
}
const dryRun = Boolean(DRY_RUN);
const PAUSE_MS = 3000;
const USER_AGENT = "Mozilla/5.0 (compatible; RecipeHubPriceCheck/1.0; personal recipe costing, one page every few seconds)";

const sb = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const seed = JSON.parse(readFileSync(new URL("../src/data/seed.json", import.meta.url), "utf8")) as { products: Product[] };
const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg" }).format(new Date());

type Edits = Record<string, Product | null>;
interface Hold {
  product_key: string;
  store: PriceStore;
  today: number;
  regular: number;
  dismissed: boolean;
}

async function must<T>(what: string, p: PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(`${what}: ${JSON.stringify(error)}`);
  return data;
}

async function loadCatalog(): Promise<Record<string, unknown>> {
  const row = await must("read catalogue", sb.from("book_parts").select("body").eq("part", "catalog").maybeSingle());
  return ((row as { body?: Record<string, unknown> } | null)?.body ?? { productEdits: {}, categories: [] }) as Record<string, unknown>;
}

/** Every Product the app shows: spreadsheet ones, then Member-added ones, with the catalogue's edits on top. */
function products(edits: Edits, added: Record<string, Product>): Product[] {
  const base = new Map<string, Product>();
  for (const p of seed.products) base.set(p.key, p);
  for (const [k, p] of Object.entries(added)) base.set(k, p);
  for (const [k, p] of Object.entries(edits)) {
    if (p === null) base.delete(k);
    else base.set(k, p);
  }
  return [...base.values()];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function readPage(link: string): Promise<string> {
  const res = await fetch(link, {
    headers: { "User-Agent": USER_AGENT, Accept: "text/html", "Accept-Language": "en-ZA,en;q=0.9" },
    redirect: "follow",
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

async function main() {
  const catalog = await loadCatalog();
  const added = Object.fromEntries(
    ((await must("read added products", sb.from("products").select("key, body"))) as { key: string; body: Product }[]).map((r) => [r.key, r.body]),
  );
  const holds = new Map(
    ((await must("read held prices", sb.from("price_holds").select("product_key, store, today, regular, dismissed"))) as Hold[]).map((h) => [
      `${h.product_key}|${h.store}`,
      h,
    ]),
  );

  let list = products((catalog.productEdits as Edits) ?? {}, added).sort((a, b) => a.key.localeCompare(b.key));
  if (LIMIT) list = list.slice(0, Number(LIMIT));

  const found = new Map<string, { store: PriceStore; price: FoundPrice }[]>();
  const updated: string[] = [];
  const held: { key: string; store: PriceStore; link: string; was: Product; price: FoundPrice }[] = [];
  const failed: string[] = [];
  /** A store that refused us (HTTP 401/403/429) three times in a row: don't ask it again this run. */
  const refusals: Record<PriceStore, number> = { woolworths: 0, checkers: 0 };
  const refused = new Set<PriceStore>();
  const clearHolds: { key: string; store: PriceStore }[] = [];
  let checked = 0;

  for (const p of list) {
    for (const store of ["woolworths", "checkers"] as const) {
      const link = priceLink(p, store);
      if (!link || refused.has(store)) continue;
      if (checked++) await sleep(PAUSE_MS);
      let price: FoundPrice | null = null;
      try {
        const html = await readPage(link);
        price = store === "woolworths" ? parseWoolworths(html, link) : parseCheckers(html);
        if (!price) throw new Error("no price on the page");
      } catch (e) {
        const message = (e as Error).message;
        if (/^HTTP (401|403|429)$/.test(message)) {
          if (++refusals[store] >= 3) refused.add(store);
        } else refusals[store] = 0;
        failed.push(`${p.name} (${store}): ${message}`);
        continue;
      }
      refusals[store] = 0;
      const hold = holds.get(`${p.key}|${store}`);
      const decision = decide(p, store, price);
      if (decision === "hold") {
        // Held already at this price: leave it, dismissed or not.
        if (!hold || hold.today !== price.today || hold.regular !== price.regular) held.push({ key: p.key, store, link, was: p, price });
        continue;
      }
      if (hold) clearHolds.push({ key: p.key, store });
      if (decision === "update") {
        found.set(p.key, [...(found.get(p.key) ?? []), { store, price }]);
        updated.push(`${p.name} (${store})`);
      }
    }
  }

  if (!dryRun) {
    if (found.size) {
      // Re-read just before writing, so an Editor's change during the run isn't lost.
      const fresh = await loadCatalog();
      const edits: Edits = { ...((fresh.productEdits as Edits) ?? {}) };
      const now = new Map(products(edits, added).map((p) => [p.key, p]));
      for (const [key, prices] of found) {
        let p = now.get(key);
        if (!p) continue;
        for (const { store, price } of prices) p = withPrice(p, store, price, date);
        edits[key] = p;
      }
      await must(
        "save catalogue",
        sb.from("book_parts").upsert({ part: "catalog", body: { ...fresh, productEdits: edits }, updated_at: new Date().toISOString(), updated_by: null }),
      );
    }
    for (const h of held) {
      const was = h.store === "woolworths" ? { today: h.was.today, regular: h.was.regular } : { today: h.was.checkers?.price ?? null, regular: h.was.checkers?.regular ?? null };
      await must(
        "hold price",
        sb.from("price_holds").upsert({
          product_key: h.key,
          store: h.store,
          today: h.price.today,
          regular: h.price.regular,
          was_today: was.today,
          was_regular: was.regular,
          link: h.link,
          found_on: date,
          dismissed: false,
        }),
      );
    }
    for (const c of clearHolds) await must("clear held price", sb.from("price_holds").delete().eq("product_key", c.key).eq("store", c.store));
  }

  const summary = [
    `## Price Check ${date}${dryRun ? " (dry run, nothing saved)" : ""}`,
    "",
    `Pages read: ${checked}. Prices updated: ${updated.length}. Held for an Editor (over 30% change): ${held.length}. Couldn't read: ${failed.length}.`,
    "",
    ...(updated.length ? ["### Updated", ...updated.map((s) => `- ${s}`), ""] : []),
    ...(held.length ? ["### Held", ...held.map((h) => `- ${h.was.name} (${h.store}): R${h.price.today}`), ""] : []),
    ...[...refused].map((store) => `**${store} refused the check (blocked), so its prices weren't checked this time.**\n`),
    ...(failed.length ? ["### Couldn't read", ...failed.map((s) => `- ${s}`), ""] : []),
  ].join("\n");
  console.log(summary);
  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, summary + "\n");

  // Most Woolworths pages failing means it blocked the job or changed its pages: fail so GitHub emails.
  // (Checkers blocks GitHub's servers, so its prices stay manual; that isn't a failure.)
  const woolworths = failed.filter((f) => f.includes("(woolworths):"));
  const woolworthsRead = list.filter((p) => priceLink(p, "woolworths")).length;
  if (woolworthsRead && woolworths.length / woolworthsRead > 0.5) {
    console.error("More than half the Woolworths pages couldn't be read.");
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
