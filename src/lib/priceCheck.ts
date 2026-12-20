import type { Product } from "../types";

/**
 * The daily Price Check (scripts/update-prices.ts) reads each Product's public product page at
 * Woolworths and, where it has a matched Checkers equivalent, at Checkers. A new price within
 * HOLD_RATIO of the current one goes straight into the catalogue; a bigger jump is held for an
 * Editor to accept on the Prices tab, since it is more often a misread page or a changed listing
 * than a real price change. Everything here is pure so the app and the script share it.
 */

export type PriceStore = "woolworths" | "checkers";

/** Prices read from a product page: on the shelf now, and without any promotion. */
export interface FoundPrice {
  today: number;
  regular: number;
}

/** A change bigger than this share of the current price is held for an Editor. */
export const HOLD_RATIO = 0.3;

const money = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v.replace(/[^\d.]/g, "")) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
};

/** The JSON object that starts at `start` (an index of "{"), or null. Strings may contain braces. */
function objectAt(text: string, start: number): unknown {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) {
      try {
        return JSON.parse(text.slice(start, i + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

function jsonLdProducts(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    try {
      const data = JSON.parse(m[1]);
      for (const item of Array.isArray(data) ? data : [data]) if (item?.["@type"] === "Product") out.push(item);
    } catch {
      // Not every block parses; skip it.
    }
  }
  return out;
}

function jsonLdPrice(html: string): number | null {
  for (const p of jsonLdProducts(html)) {
    const offers = Array.isArray(p.offers) ? p.offers : [p.offers];
    for (const o of offers as { price?: unknown }[]) {
      const price = money(o?.price);
      if (price != null) return price;
    }
  }
  return null;
}

/** The Woolworths barcode in a product link, e.g. …/A-6009195030636 → 6009195030636. */
export function woolworthsSku(link: string): string | null {
  return link.match(/\/A-(\d+)/)?.[1] ?? null;
}

/**
 * Woolworths product pages carry prices for each price zone in their page state; the site's
 * default zone is the one a visitor sees before choosing a store. `ListPrice` is only set when the
 * item is on promotion. Falls back to the page's structured data (shelf price only).
 */
export function parseWoolworths(html: string, link: string): FoundPrice | null {
  const sku = woolworthsSku(link);
  const zone = html.match(/"defaultPriceListId"\s*:\s*"([^"]+)"/)?.[1];
  const at = html.indexOf('"productPrices":');
  if (sku && zone && at >= 0) {
    const all = objectAt(html, html.indexOf("{", at)) as Record<string, Record<string, { skuPrices?: Record<string, { SalePrice?: unknown; ListPrice?: unknown }> }>> | null;
    const prices = all?.[sku]?.[zone]?.skuPrices?.[sku];
    const today = money(prices?.SalePrice);
    if (today != null) {
      const listed = money(prices?.ListPrice);
      return { today, regular: listed != null && listed > today ? listed : today };
    }
  }
  const today = jsonLdPrice(html);
  return today == null ? null : { today, regular: today };
}

/**
 * Checkers (Sixty60) product pages are rendered for the site's default store. The product in their
 * page data has `price` and `discountedPrice` in rand, and `oldPrice` in cents (÷ `priceFactor`)
 * when it is on promotion. Falls back to structured data (shelf price only).
 */
export function parseCheckers(html: string): FoundPrice | null {
  const m = html.match(/<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (m) {
    let product: Record<string, unknown> | undefined;
    try {
      product = JSON.parse(m[1])?.props?.pageProps?.serverProduct;
    } catch {
      product = undefined;
    }
    const price = money(product?.price);
    if (product && price != null) {
      const discounted = money(product.discountedPrice);
      const today = discounted != null && discounted < price ? discounted : price;
      const factor = typeof product.priceFactor === "number" && product.priceFactor > 0 ? product.priceFactor : 100;
      const old = product.isOnPromotion === true ? money(Number(product.oldPrice) / factor) : null;
      return { today, regular: Math.max(price, old ?? 0) };
    }
  }
  const today = jsonLdPrice(html);
  return today == null ? null : { today, regular: today };
}

/** The current shelf and regular price the catalogue has for a Product at a store. */
export function currentPrice(p: Product, store: PriceStore): { today: number | null; regular: number | null } {
  if (store === "checkers") return { today: p.checkers?.price ?? null, regular: p.checkers?.regular ?? p.checkers?.price ?? null };
  return { today: p.today, regular: p.regular ?? p.today };
}

/** The page to read for a Product at a store, or null when there's nothing to check. */
export function priceLink(p: Product, store: PriceStore): string | null {
  if (store === "woolworths") return /^https:\/\/www\.woolworths\.co\.za\//.test(p.link) ? p.link : null;
  const c = p.checkers;
  if (!c || c.match === "none" || !c.link) return null;
  return /^https:\/\/(www\.|products\.)?checkers\.co\.za\//.test(c.link) ? c.link : null;
}

export type PriceDecision = "same" | "update" | "hold";

/** Whether a price read from a page goes straight in, is held for an Editor, or changes nothing. */
export function decide(p: Product, store: PriceStore, found: FoundPrice, ratio = HOLD_RATIO): PriceDecision {
  const now = currentPrice(p, store);
  if (now.today === found.today && now.regular === found.regular) return "same";
  const jump = (a: number | null, b: number) => a != null && a > 0 && Math.abs(b - a) / a > ratio;
  return jump(now.today, found.today) || jump(now.regular, found.regular) ? "hold" : "update";
}

/** The Product with a store's new prices, checked on `date`. */
export function withPrice(p: Product, store: PriceStore, found: FoundPrice, date: string): Product {
  if (store === "woolworths") return { ...p, today: found.today, regular: found.regular, updated: date };
  if (!p.checkers) return p;
  // Checkers keeps `regular` empty unless the item is on promotion.
  const regular = found.regular > found.today ? found.regular : null;
  return { ...p, checkers: { ...p.checkers, price: found.today, regular, updated: date } };
}
