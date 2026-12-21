/**
 * What the Prices page works out from a Store Comparison: which week it compares, and which
 * products are cheaper at each store.
 */
import type { ShoppingItem, StoreComparison } from "./costing";
import { addDays, parseIso, weekStart } from "./dates";
import type { StoreId } from "../types";

/** Monday of the week Prices compares: next week from Friday on, this week before that. */
export function priceWeek(now: string): { monday: string; next: boolean } {
  const monday = weekStart(now);
  const day = (parseIso(now).getDay() + 6) % 7; // Monday 0 … Sunday 6
  return day >= 4 ? { monday: addDays(monday, 7), next: true } : { monday, next: false };
}

export interface Cheaper {
  item: ShoppingItem;
  /** What the dearer store would charge, and the cheaper one. */
  dearer: number;
  cheaper: number;
  saving: number;
}

/**
 * Products in the week's list that cost less at `at` than at the other store, biggest saving
 * first, `limit` at most. Only products priced at both stores, with a real match at Checkers.
 */
export function cheaperAt(comparison: StoreComparison, at: StoreId, limit = 4): Cheaper[] {
  const out: Cheaper[] = [];
  const items = new Map(comparison[at].items.map((i) => [i.product.key, i]));
  for (const [key, row] of comparison.byProduct) {
    const item = items.get(key);
    if (!item || item.coveredByPantry || row.woolworths == null || row.checkers == null) continue;
    const here = row[at];
    const there = at === "checkers" ? row.woolworths : row.checkers;
    if (here == null || there - here < 0.5) continue;
    out.push({ item, dearer: there, cheaper: here, saving: there - here });
  }
  return out.sort((a, b) => b.saving - a.saving || a.item.product.name.localeCompare(b.item.product.name)).slice(0, limit);
}
