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
import { fileURLToPath } from "node:url";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Product } from "../src/types.ts";
import { decide, parseCheckers, parseWoolworths, priceLink, withPrice, type FoundPrice, type PriceStore } from "../src/lib/priceCheck.ts";

const PAUSE_MS = 3000;
const USER_AGENT = "Mozilla/5.0 (compatible; RecipeHubPriceCheck/1.0; personal recipe costing, one page every few seconds)";

const seed = JSON.parse(readFileSync(new URL("../src/data/seed.json", import.meta.url), "utf8")) as { products: Product[] };
const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg" }).format(new Date());

type Edits = Record<string, Product | null>;
interface Hold {
  product_key: string;
  store: PriceStore;
  today: number;
  regular: number;
  link: string;
}

async function must<T>(what: string, p: PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(`${what}: ${JSON.stringify(error)}`);
  return data;
}

async function loadCatalog(sb: SupabaseClient) {
  const row = await must("read catalogue", sb.from("book_parts").select("body, updated_at").eq("part", "catalog").maybeSingle());
  return {
    body: (row?.body ?? { productEdits: {}, categories: [] }) as Record<string, unknown>,
    version: (row?.updated_at ?? null) as string | null,
  };
}

async function loadAdded(sb: SupabaseClient): Promise<Record<string, Product>> {
  const rows = await must("read added products", sb.from("products").select("key, body"));
  return Object.fromEntries((rows ?? []).map(r => [r.key, r.body]));
}

/** Every Product the app shows: spreadsheet ones, then Member-added ones, with the catalogue's edits on top. */
function products(seeded: Product[], edits: Edits, added: Record<string, Product>): Product[] {
  const base = new Map<string, Product>();
  for (const p of seeded) base.set(p.key, p);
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

const stores = ["woolworths", "checkers"] as const;

export async function runPriceCheck(
  sb: SupabaseClient,
  { dryRun = false, limit, seeded = seed.products, read = readPage, pause = PAUSE_MS }:
    { dryRun?: boolean; limit?: number; seeded?: Product[]; read?: typeof readPage; pause?: number } = {},
) {
  const catalog = await loadCatalog(sb);
  let list = products(seeded, catalog.body.productEdits as Edits ?? {}, await loadAdded(sb))
    .sort((a, b) => a.key.localeCompare(b.key));
  if (limit !== undefined) list = list.slice(0, limit);

  const found: { product: Product; store: PriceStore; link: string; price: FoundPrice }[] = [];
  const updated: string[] = [];
  const held: { key: string; store: PriceStore; link: string; was: Product; price: FoundPrice }[] = [];
  const failed: string[] = [];
  const stale: string[] = [];
  const clearHolds: { key: string; store: PriceStore }[] = [];
  const counts = {
    woolworths: { attempted: 0, successful: 0, skipped: 0, refusals: 0 },
    checkers: { attempted: 0, successful: 0, skipped: 0, refusals: 0 },
  };

  for (const p of list) {
    for (const store of stores) {
      const link = priceLink(p, store);
      if (!link) continue;
      const count = counts[store];
      if (count.refusals >= 3) {
        count.skipped++;
        continue;
      }
      if (pause && (found.length || failed.length)) await sleep(pause);
      count.attempted++;
      try {
        const html = await read(link);
        const price = store === "woolworths" ? parseWoolworths(html, link) : parseCheckers(html);
        if (!price) throw new Error("no price on the page");
        count.successful++;
        count.refusals = 0;
        found.push({ product: p, store, link, price });
      } catch (e) {
        const message = (e as Error).message;
        count.refusals = /^HTTP (401|403|429)$/.test(message) ? count.refusals + 1 : 0;
        failed.push(`${p.name} (${store}): ${message}`);
      }
    }
  }

  // Decide only after the slow page reads. An Editor may have changed the
  // baseline, replaced a listing, or removed a Product in the meantime.
  const holds = new Map(
    ((await must("read held prices", sb.from("price_holds").select("product_key, store, today, regular, link"))) as Hold[]).map((h) => [
      `${h.product_key}|${h.store}`, h,
    ]),
  );
  const added = await loadAdded(sb);
  const fresh = await loadCatalog(sb);
  const edits: Edits = { ...(fresh.body.productEdits as Edits) };
  const now = new Map(products(seeded, edits, added).map(p => [p.key, p]));
  for (const { product, store, link, price } of found) {
    const key = product.key;
    const p = now.get(key);
    const before = store === "checkers" ? product.checkers : product;
    const listing = store === "checkers" ? p?.checkers : p;
    if (!p || priceLink(p, store) !== link || product.unit !== p.unit ||
        before?.packSize !== listing?.packSize || before?.name !== listing?.name) {
      stale.push(`${product.name} (${store})`);
      continue;
    }
    const hold = holds.get(`${key}|${store}`);
    const decision = decide(p, store, price);
    if (decision === "hold") {
      if (hold?.link !== link || hold.today !== price.today || hold.regular !== price.regular) {
        held.push({ key, store, link, was: p, price });
      }
      continue;
    }
    if (hold) clearHolds.push({ key, store });
    if (decision === "update") {
      edits[key] = withPrice(p, store, price, date);
      now.set(key, edits[key]);
      updated.push(`${p.name} (${store})`);
    }
  }

  if (!dryRun) {
    if (updated.length) {
      // A second edit between the reread and save invalidates this decision.
      // Insert only when no row existed so a concurrent insert also conflicts.
      const updated_at = new Date(Math.max(Date.now(), fresh.version ? Date.parse(fresh.version) + 1 : 0)).toISOString();
      const values = { body: { ...fresh.body, productEdits: edits }, updated_at, updated_by: null };
      const save = fresh.version === null
        ? sb.from("book_parts").insert({ part: "catalog", ...values })
        : sb.from("book_parts").update(values).eq("part", "catalog").eq("updated_at", fresh.version);
      const saved = await must("save catalogue", save.select("part"));
      if (!saved?.length) throw new Error("Catalogue changed during the price check. Run the check again.");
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
    ...stores.map(store => {
      const c = counts[store];
      return `${store}: ${c.attempted} attempted, ${c.successful} successful, ${c.skipped} skipped.\n`;
    }),
    `Prices updated: ${updated.length}. Held for an Editor (over 30% change): ${held.length}. Couldn't read: ${failed.length}.`,
    "",
    ...(updated.length ? ["### Updated", ...updated.map((s) => `- ${s}`), ""] : []),
    ...(held.length ? ["### Held", ...held.map((h) => `- ${h.was.name} (${h.store}): R${h.price.today}`), ""] : []),
    ...stores.filter(store => counts[store].refusals >= 3).map(store => `**Stopped checking ${store} after three refusals.**\n`),
    ...(stale.length ? ["### Listings changed during the check", ...stale.map(s => `- ${s}`), ""] : []),
    ...(failed.length ? ["### Couldn't read", ...failed.map((s) => `- ${s}`), ""] : []),
  ].join("\n");
  // A Checkers cutoff is expected on GitHub. A Woolworths cutoff is always
  // a failure, even when many eligible pages were skipped after the block.
  const w = counts.woolworths;
  return { summary, counts, failed: w.refusals >= 3 || w.successful * 2 < w.attempted + w.skipped };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { SUPABASE_URL, SUPABASE_SECRET_KEY, DRY_RUN, LIMIT, GITHUB_STEP_SUMMARY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
    console.error("Set SUPABASE_URL and SUPABASE_SECRET_KEY.");
    process.exit(2);
  }
  const sb = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { summary, failed } = await runPriceCheck(sb, { dryRun: Boolean(DRY_RUN), limit: LIMIT ? Number(LIMIT) : undefined });
  console.log(summary);
  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, summary + "\n");
  if (failed) {
    console.error("Woolworths blocked the check or fewer than half its pages could be read.");
    process.exitCode = 1;
  }
}
