import type { PriceBasis, Product, Recipe, StoreId } from "../types";
import type { Pantry } from "./kitchen";

export interface Catalog {
  products: Map<string, Product>;
  recipes: Map<string, Recipe>;
  basis: PriceBasis;
  /** Store to cost with. Defaults to Woolworths. */
  store?: StoreId;
}

export const STORE_NAMES: Record<StoreId, string> = { woolworths: "Woolworths", checkers: "Checkers" };

export function priceOf(p: Product, basis: PriceBasis): number | null {
  return basis === "regular" ? (p.regular ?? p.today) : p.today;
}

export function onPromotion(p: Product): boolean {
  return p.today != null && p.regular != null && p.today < p.regular;
}

/** What you'd actually buy for a product at a store. */
export interface Offer {
  store: StoreId;
  name: string;
  price: number | null;
  packSize: number | null;
  link: string;
  promo: boolean;
  /** The chosen store has no equivalent, so the Woolworths product stands in. */
  fallback: boolean;
}

export function offerFor(p: Product, store: StoreId = "woolworths", basis: PriceBasis = "today"): Offer {
  const c = p.checkers;
  // A matched offer with missing data is still a Checkers item.
  if (store === "checkers" && c && c.match !== "none") {
    return {
      store: "checkers",
      name: c.name,
      price: basis === "regular" ? (c.regular ?? c.price) : c.price,
      packSize: c.packSize,
      link: c.link,
      promo: c.regular != null && c.price != null && c.price < c.regular,
      fallback: false,
    };
  }
  return {
    store: "woolworths",
    name: p.name,
    price: priceOf(p, basis),
    packSize: p.packSize,
    link: p.link,
    promo: onPromotion(p),
    fallback: store !== "woolworths",
  };
}

/** Ignore tiny rounding differences consistently when checking Pantry amounts. */
export function coversQuantity(available: number, needed: number): boolean {
  return available > 0 && available + 1e-9 >= needed;
}

/** Packs needed to cover qty. Tiny tolerance so 500 g of a 500 g pack is 1 pack, not 2. */
export function packsFor(qty: number, packSize: number): number {
  if (qty <= 0) return 0;
  return Math.max(1, Math.ceil(qty / packSize - 1e-9));
}

/** One product amount a recipe needs, after expanding recipes used as ingredients. */
export interface Need {
  productKey: string;
  qty: number;
  /** Top-level recipe the need came from. */
  recipeId: string;
  /** Ingredient text as written. */
  text: string;
}

export interface LooseItem {
  text: string;
  recipeId: string;
  note?: string;
}

export interface Expansion {
  needs: Need[];
  basics: LooseItem[];
  missing: LooseItem[];
  /** Lines that can't be costed: no product picked, product deleted, or no amount. */
  problems: LooseItem[];
}

/** Flatten a recipe (made `batches` times) into product amounts. */
export function expandRecipe(
  recipeId: string,
  batches: number,
  catalog: Catalog,
  into: Expansion = { needs: [], basics: [], missing: [], problems: [] },
  topId: string = recipeId,
  seen: Set<string> = new Set(),
): Expansion {
  const recipe = catalog.recipes.get(recipeId);
  if (!recipe || seen.has(recipeId)) return into;
  const path = new Set(seen).add(recipeId);
  for (const line of recipe.lines) {
    const item = { text: line.text, recipeId: topId, note: line.note };
    if (line.kind === "basic") into.basics.push(item);
    else if (line.kind === "missing") into.missing.push(item);
    else if (line.kind === "recipe") {
      if (!line.recipeId || !catalog.recipes.has(line.recipeId) || path.has(line.recipeId)) into.problems.push(item);
      else expandRecipe(line.recipeId, batches * (line.qty ?? 1), catalog, into, topId, path);
    } else {
      const product = line.productKey ? catalog.products.get(line.productKey) : undefined;
      if (!product || !line.qty || line.qty <= 0) into.problems.push(item);
      else into.needs.push({ productKey: product.key, qty: line.qty * batches, recipeId: topId, text: line.text });
    }
  }
  return into;
}

/** Cost of the share of each pack actually used. null when the product has no price or pack size. */
export function usedCost(product: Product, qty: number, catalog: Catalog): number | null {
  const offer = offerFor(product, catalog.store, catalog.basis);
  if (offer.price == null || !offer.packSize) return null;
  return (qty / offer.packSize) * offer.price;
}

export interface ShoppingItem {
  product: Product;
  offer: Offer;
  /** Everything the Plan needs, before the Pantry. */
  qty: number;
  /** Of `qty`, what the Pantry covers (0 with no Pantry, or for an item set to Buy anyway). */
  fromPantry: number;
  /** What's still to buy: `qty` less `fromPantry`. Packs and cost are for this. */
  toBuy: number;
  /** The Pantry covers all of it: nothing to buy. */
  coveredByPantry: boolean;
  /** The Member chose Buy anyway: the full amount is to buy, ignoring the Pantry. */
  buyAnyway: boolean;
  /** An earlier Got was used or no longer covers the remaining Planned Meals. */
  needsNewTick: boolean;
  /** Unknown when the pack size is missing. */
  packs: number | null;
  /** Full packs × price. Unknown when the price or pack size is missing. */
  cost: number | null;
  usedCost: number | null;
  /** Amount left over in the last pack. */
  leftover: number;
  uses: Need[];
}

export interface ShoppingList {
  items: ShoppingItem[];
  basics: LooseItem[];
  missing: LooseItem[];
  problems: LooseItem[];
  /** Subtotal of priced packs. Use shoppingEstimate for a full quote. */
  total: number;
  /** Subtotal of priced ingredients used. */
  usedTotal: number;
  unpriced: number;
  /** Items priced at Woolworths because the chosen store has no equivalent. */
  fallbacks: number;
}

/**
 * What a Shopping List nets against: the Member's Pantry, whose Pantry Items come off what the
 * Plan needs, and the Products they chose to Buy anyway. Leave it out to buy everything.
 */
export interface PantryNetting {
  pantry?: Pantry;
  stockAfterGot?: ReadonlyMap<string, number>;
  usedSinceGot?: ReadonlySet<string>;
  /** Already made and debited from the Pantry. Only applies to Planned Meals. */
  cookedMealIds?: ReadonlySet<string>;
  /** Product keys to Buy anyway: the full amount, whatever the Pantry holds. */
  buyAnyway?: Iterable<string>;
}

type ShoppingEntry = { id?: string; recipeId: string; batches: number };

export function buildShoppingList(entries: ShoppingEntry[], catalog: Catalog, netting: PantryNetting = {}): ShoppingList {
  const buyAnyway = new Set(netting.buyAnyway ?? []);
  const expansion: Expansion = { needs: [], basics: [], missing: [], problems: [] };
  for (const e of entries) {
    if (e.id && netting.cookedMealIds?.has(e.id)) continue;
    expandRecipe(e.recipeId, e.batches, catalog, expansion);
  }

  const byProduct = new Map<string, Need[]>();
  for (const need of expansion.needs) {
    const list = byProduct.get(need.productKey) ?? [];
    list.push(need);
    byProduct.set(need.productKey, list);
  }

  const items: ShoppingItem[] = [];
  let total = 0;
  let usedTotal = 0;
  let unpriced = 0;
  let fallbacks = 0;
  for (const [key, uses] of byProduct) {
    const product = catalog.products.get(key)!;
    const offer = offerFor(product, catalog.store, catalog.basis);
    const qty = uses.reduce((s, u) => s + u.qty, 0);
    const anyway = buyAnyway.has(key);
    const stock = netting.stockAfterGot?.get(key);
    const needsNewTick = stock != null && (!coversQuantity(stock, qty) || netting.usedSinceGot?.has(key) === true);
    const inPantry = anyway ? 0 : needsNewTick ? stock : (netting.pantry?.get(key)?.amount ?? 0);
    const fromPantry = Math.min(qty, Math.max(0, inPantry));
    const coveredByPantry = coversQuantity(fromPantry, qty);
    const toBuy = coveredByPantry ? 0 : qty - fromPantry;
    const packSize = offer.packSize || 0;
    const packs = coveredByPantry ? 0 : packSize ? packsFor(toBuy, packSize) : null;
    const cost = coveredByPantry ? 0 : packs == null || offer.price == null ? null : packs * offer.price;
    const used = usedCost(product, qty, catalog);
    if (cost == null) unpriced++;
    if (offer.fallback && !coveredByPantry) fallbacks++;
    total += cost ?? 0;
    usedTotal += used ?? 0;
    items.push({
      product,
      offer,
      qty,
      fromPantry,
      toBuy,
      coveredByPantry,
      buyAnyway: anyway,
      needsNewTick,
      packs,
      cost,
      usedCost: used,
      leftover: packSize && packs ? packs * packSize - toBuy : 0,
      uses,
    });
  }
  items.sort((a, b) => a.product.section.localeCompare(b.product.section) || a.product.name.localeCompare(b.product.name));

  return { items, basics: expansion.basics, missing: expansion.missing, problems: expansion.problems, total, usedTotal, unpriced, fallbacks };
}

/** Stock on hand can make a basket free even when its ingredients have unknown value. */
export function shoppingEstimate(list: ShoppingList): number | null {
  return list.unpriced || list.problems.length || list.missing.length ? null : list.total;
}

export function usageEstimate(list: ShoppingList): number | null {
  return list.problems.length || list.missing.length || list.items.some((item) => item.usedCost == null)
    ? null : list.usedTotal;
}

export interface RecipeSummary {
  /** Cost of the share of each pack the recipe uses. */
  perMake: number | null;
  /** Full packs you'd buy to make it from scratch. */
  shop: number | null;
  fallbacks: number;
  substitutes: number;
  basics: number;
  missing: number;
  problems: number;
}

export function summarizeRecipe(recipe: Recipe, catalog: Catalog): RecipeSummary {
  const list = buildShoppingList([{ recipeId: recipe.id, batches: 1 }], catalog);
  return {
    perMake: usageEstimate(list),
    shop: shoppingEstimate(list),
    fallbacks: list.fallbacks,
    substitutes: recipe.lines.filter((l) => l.substitute).length,
    basics: list.basics.length,
    missing: list.missing.length,
    problems: list.problems.length + list.unpriced,
  };
}

/** Cost of one recipe line, for the recipe detail table. */
export function lineCost(line: Recipe["lines"][number], catalog: Catalog): number | null {
  if (line.kind === "product") {
    const product = line.productKey ? catalog.products.get(line.productKey) : undefined;
    if (!product || !line.qty) return null;
    return usedCost(product, line.qty, catalog);
  }
  if (line.kind === "recipe") {
    const sub = line.recipeId ? catalog.recipes.get(line.recipeId) : undefined;
    if (!sub) return null;
    return usageEstimate(buildShoppingList([{ recipeId: sub.id, batches: line.qty ?? 1 }], catalog));
  }
  return line.kind === "missing" ? null : 0;
}

export interface StoreComparison {
  woolworths: ShoppingList;
  checkers: ShoppingList;
  /** Lowest known price per product, null if any product has no price at either store. */
  split: number | null;
  /** Items cheaper at Checkers in the split. */
  splitCheckers: number;
  /** Per product: full-pack cost at each store (Checkers null when there's no equivalent). */
  byProduct: Map<string, { woolworths: number | null; checkers: number | null }>;
}

/** Cost the same plan at both stores, and work out the cheapest split. */
export function compareStores(entries: ShoppingEntry[], catalog: Catalog, netting: PantryNetting = {}): StoreComparison {
  const woolworths = buildShoppingList(entries, { ...catalog, store: "woolworths" }, netting);
  const checkers = buildShoppingList(entries, { ...catalog, store: "checkers" }, netting);
  const byProduct = new Map<string, { woolworths: number | null; checkers: number | null }>();
  for (const i of woolworths.items) byProduct.set(i.product.key, { woolworths: i.cost, checkers: null });
  for (const i of checkers.items) {
    const row = byProduct.get(i.product.key)!;
    row.checkers = i.offer.fallback ? null : i.cost;
  }
  let split = 0;
  let splitCheckers = 0;
  for (const row of byProduct.values()) {
    const w = row.woolworths;
    const c = row.checkers;
    if (c != null && (w == null || c < w)) {
      split += c;
      splitCheckers++;
    } else if (w != null) split += w;
    else return { woolworths, checkers, split: null, splitCheckers: 0, byProduct };
  }
  return { woolworths, checkers, split, splitCheckers, byProduct };
}

/** Only quote a full basket or name a winner when every required price is known. */
export function basketTotals(comparison: StoreComparison, extras: readonly { price: number | null }[]) {
  let extraCost: number | null = 0;
  for (const extra of extras) {
    if (extra.price == null) {
      extraCost = null;
      break;
    }
    extraCost += extra.price;
  }
  const total = (list: ShoppingList) => {
    const estimate = shoppingEstimate(list);
    return estimate == null || extraCost == null ? null : estimate + extraCost;
  };
  const woolworths = total(comparison.woolworths);
  const checkers = total(comparison.checkers);
  const split = woolworths == null || checkers == null || comparison.split == null || extraCost == null
    ? null : comparison.split + extraCost;
  return { woolworths, checkers, split, extraCost };
}
