/**
 * The kitchen: each Member's Pantry, worked out from their pantry history.
 *
 * The Pantry is never stored as amounts. A Member's private data keeps a list
 * of pantry events (Got, Added, Correction…), and `buildPantry` folds them, in
 * order, into the amount left of each Product. Undoing something (un-ticking
 * Got) removes its event, so the amounts follow.
 *
 * To add a new kind of event (e.g. Cooked), add it to `PantryEvent`, give it a
 * case in `applyEvent`, and add functions that put it in and take it out of a
 * history.
 */
import type { PlanEntry } from "../types";
import { coversQuantity, expandRecipe, usedCost, type Catalog, type PantryNetting, type ShoppingList } from "./costing";
import { uid } from "./format";

interface EventBase {
  /** Unique in the history, including repeated Got events for a Product in one week. */
  id: string;
  /** ISO date it happened. */
  at: string;
  productKey: string;
}

/** A Shopping List item ticked Got: adds its packs × pack size, in the Product's unit. */
export interface GotEvent extends EventBase {
  kind: "got";
  amount: number;
  /** Monday of the Shopping List's week. */
  week: string;
}

/** A Product put in by hand: adds the amount. */
export interface AddedEvent extends EventBase {
  kind: "added";
  amount: number;
}

/** A Correction: sets the Pantry Item to this amount (0 clears it). */
export interface CorrectionEvent extends EventBase {
  kind: "correction";
  amount: number;
}

/**
 * One Product a Cooked Planned Meal used: takes the amount out. A Cooked meal
 * puts one of these in the history per Product it uses, all with its `meal` id.
 */
export interface CookedEvent extends EventBase {
  kind: "cooked";
  amount: number;
  /** The Planned Meal's id. */
  meal: string;
}

/** A meal with only basics or unmatched lines has no stock to deduct. */
interface CookedMarker {
  kind: "cooked";
  marker: true;
  id: string;
  meal: string;
  at: string;
}

type StockEvent = GotEvent | AddedEvent | CorrectionEvent | CookedEvent;
export type PantryEvent = StockEvent | CookedMarker;

export interface PantryItem {
  productKey: string;
  /** Amount left, in the Product's unit. Always more than zero. */
  amount: number;
  /** ISO date it was last Got, or null if it was only added by hand since it was last empty. */
  lastGot: string | null;
}

/** Product key → Pantry Item. Only Products with something left are in it. */
export type Pantry = Map<string, PantryItem>;

export const gotId = (week: string, productKey: string) => `got:${week}:${productKey}`;

const later = (a: string | null, b: string) => (a == null || b > a ? b : a);

function applyEvent(item: PantryItem, e: StockEvent): PantryItem {
  switch (e.kind) {
    case "got":
      return { ...item, amount: item.amount + e.amount, lastGot: later(item.lastGot, e.at) };
    case "added":
      return { ...item, amount: item.amount + e.amount };
    case "correction":
      return { ...item, amount: e.amount };
    case "cooked":
      return { ...item, amount: item.amount - e.amount };
  }
}

/** Fold a pantry history, oldest first, into a Pantry. */
export function buildPantry(history: readonly PantryEvent[]): Pantry {
  const pantry: Pantry = new Map();
  for (const e of history) {
    if (!("productKey" in e)) continue;
    const item = pantry.get(e.productKey) ?? { productKey: e.productKey, amount: 0, lastGot: null };
    const next = applyEvent(item, e);
    // Never below zero; an empty item leaves the Pantry and starts afresh.
    if (next.amount > 0) pantry.set(e.productKey, next);
    else pantry.delete(e.productKey);
  }
  return pantry;
}

/** Amount of a Product left in the Pantry (0 if none). */
export function pantryAmount(pantry: Pantry, productKey: string): number {
  return pantry.get(productKey)?.amount ?? 0;
}

/** Only the latest Got is the current tick. Earlier Got events still
 * contribute stock in their original position relative to Cooked events. */
function latestGotEvents(history: readonly PantryEvent[], week: string, got?: string[]) {
  const keys = got && new Set(got);
  const gotEvents = new Map<string, GotEvent>();
  for (const event of history) {
    if (event.kind === "got" && event.week === week && (!keys || keys.has(event.productKey))) {
      gotEvents.set(event.productKey, event);
    }
  }
  return gotEvents;
}

function beforeGot(history: readonly PantryEvent[], gotEvents: Map<string, GotEvent>) {
  return buildPantry(history.filter((e) => e.kind !== "got" || gotEvents.get(e.productKey) !== e));
}

export function pantryForList(history: readonly PantryEvent[], week: string): Pantry {
  return weekNetting(history, week).pantry;
}

/** A Got stays ticked until it is used or stops covering demand.
 * After cooking, the remaining quantity is available to later meals. */
export function weekNetting(history: readonly PantryEvent[], week: string, list?: { got?: string[]; buyAnyway?: string[] }) {
  const cookedMealIds = new Set<string>();
  const usedSinceGot = new Set<string>();
  for (const event of history) {
    if (event.kind === "got" && event.week === week) usedSinceGot.delete(event.productKey);
    if (event.kind === "cooked") {
      cookedMealIds.add(event.meal);
      if ("productKey" in event && event.amount > 0) usedSinceGot.add(event.productKey);
    }
  }
  const gotEvents = latestGotEvents(history, week, list?.got);
  const current = new Map(gotEvents);
  for (const key of usedSinceGot) current.delete(key);
  const pantry = beforeGot(history, current);
  const stockAfterGot = new Map<string, number>();
  if (gotEvents.size) {
    const actual = buildPantry(history);
    for (const key of gotEvents.keys()) stockAfterGot.set(key, pantryAmount(actual, key));
  }
  return { pantry, stockAfterGot, usedSinceGot, buyAnyway: list?.buyAnyway ?? [], cookedMealIds } satisfies PantryNetting;
}

export function tickGot(history: readonly PantryEvent[], week: string, list: ShoppingList, productKey: string, at: string): PantryEvent[] {
  const item = list.items.find((i) => i.product.key === productKey);
  if (!item) return [...history]; // Extras and basics never enter the Pantry.
  const amount = item.offer.packSize && item.packs != null ? item.packs * item.offer.packSize : item.toBuy;
  // Both devices see the same purchase number for the same checkbox.
  // Buying again after cooking creates a new, independently reversible Got.
  const prior = history.filter((e) => e.kind === "got" && e.week === week && e.productKey === productKey).length;
  if (prior && coversQuantity(pantryAmount(buildPantry(history), productKey), item.qty) && !item.buyAnyway) return [...history];
  const id = prior ? `got-top-up:${prior}:${week}:${productKey}` : gotId(week, productKey);
  return [...history, { kind: "got", id, at, productKey, amount, week }];
}

export function untickGot(history: readonly PantryEvent[], week: string, productKey: string): PantryEvent[] {
  const gotEvent = latestGotEvents(history, week).get(productKey);
  return history.filter((e) => e !== gotEvent);
}

export function untickWeek(history: readonly PantryEvent[], week: string, got?: string[]): PantryEvent[] {
  const gotEvents = new Set(latestGotEvents(history, week, got).values());
  return history.filter((e) => e.kind !== "got" || !gotEvents.has(e));
}

/** Put a Product in the Pantry by hand. */
export function addToPantry(history: readonly PantryEvent[], productKey: string, amount: number, at: string, id = uid()): PantryEvent[] {
  if (!(amount > 0)) return [...history];
  return [...history, { kind: "added", id, at, productKey, amount }];
}

/** Make a Correction: set a Pantry Item to an amount. Zero (or less) clears it. */
export function correctPantry(history: readonly PantryEvent[], productKey: string, amount: number, at: string, id = uid()): PantryEvent[] {
  return [...history, { kind: "correction", id, at, productKey, amount: Math.max(0, amount) }];
}

/** Clear a Pantry Item: a Correction to zero. */
export function clearPantryItem(history: readonly PantryEvent[], productKey: string, at: string, id = uid()): PantryEvent[] {
  return correctPantry(history, productKey, 0, at, id);
}

export const cookedId = (mealId: string, productKey: string) => `cooked:${mealId}:${productKey}`;

/**
 * Mark a Planned Meal Cooked: takes out each Product its Recipe uses, scaled by
 * its batches and expanded through sub-recipes the way the Shopping List is.
 * Resizing keeps the original cooking date and position. Later stocktakes
 * still override the deduction, even if both happened on the same date.
 */
export function cookMeal(history: readonly PantryEvent[], meal: PlanEntry, catalog: Catalog, at: string): PantryEvent[] {
  const used = new Map<string, number>();
  for (const n of expandRecipe(meal.recipeId, meal.batches, catalog).needs) used.set(n.productKey, (used.get(n.productKey) ?? 0) + n.qty);
  const index = history.findIndex((event) => event.kind === "cooked" && event.meal === meal.id);
  const cookedAt = history[index]?.at ?? at;
  const cooked: PantryEvent[] = [...used].map(([productKey, amount]) => ({
    kind: "cooked", id: cookedId(meal.id, productKey), at: cookedAt, productKey, amount, meal: meal.id,
  }));
  if (!cooked.length) cooked.push({ kind: "cooked", marker: true, id: `cooked-meal:${meal.id}`, at: cookedAt, meal: meal.id });
  if (index < 0) return [...history, ...cooked];
  const next = uncookMeal(history, meal.id);
  next.splice(index, 0, ...cooked);
  return next;
}

/** Un-mark a Planned Meal Cooked: puts back exactly what marking it took out. */
export function uncookMeal(history: readonly PantryEvent[], mealId: string): PantryEvent[] {
  return history.filter((e) => !(e.kind === "cooked" && e.meal === mealId));
}

/**
 * Take Planned Meals out of a Plan. A Cooked one also gives back what it took
 * out of the Pantry, as un-marking Cooked does.
 */
export function removePlannedMeals<S extends { plan: readonly PlanEntry[]; pantry: readonly PantryEvent[] }>(state: S, mealIds: Iterable<string>): S {
  const gone = new Set(mealIds);
  return {
    ...state,
    plan: state.plan.filter((e) => !gone.has(e.id)),
    pantry: state.pantry.filter((e) => !(e.kind === "cooked" && gone.has(e.meal))),
  };
}

/** Take every Planned Meal of a deleted Recipe out of a Plan, giving back what the Cooked ones took. */
export function removeRecipeFromPlan<S extends { plan: readonly PlanEntry[]; pantry: readonly PantryEvent[] }>(state: S, recipeId: string): S {
  return removePlannedMeals(state, state.plan.filter((e) => e.recipeId === recipeId).map((e) => e.id));
}

/** Whether a Planned Meal is Cooked. */
export function isCooked(history: readonly PantryEvent[], mealId: string): boolean {
  return history.some((e) => e.kind === "cooked" && e.meal === mealId);
}

// ── Suggestions ─────────────────────────────────────────────────────────────

/** A Recipe suggested from what's in the Pantry. */
export interface Suggestion {
  recipeId: string;
  /** Share of the Recipe's Product need the Pantry covers, 0–1, weighted by cost. */
  coverage: number;
  /** Pantry Items it would use, with the amount of each (up to what's left), by Product key. */
  uses: { productKey: string; amount: number }[];
  /** Products it needs that the Pantry doesn't cover in full, by Product key. */
  buy: string[];
}

/**
 * Recipes that use what's in the Pantry, best match first. A Recipe's match is
 * the share of its Product need (one batch, by cost) the Pantry covers.
 * Basics aren't Products, so they don't count. Recipes that use nothing in
 * the Pantry aren't suggested.
 */
export function suggestRecipes(pantry: Pantry, catalog: Catalog): Suggestion[] {
  if (pantry.size === 0) return [];
  const out: Suggestion[] = [];
  for (const recipe of catalog.recipes.values()) {
    const need = new Map<string, number>();
    for (const n of expandRecipe(recipe.id, 1, catalog).needs) need.set(n.productKey, (need.get(n.productKey) ?? 0) + n.qty);
    if (need.size === 0) continue;
    let total = 0;
    let covered = 0;
    let shares = 0;
    const uses: Suggestion["uses"] = [];
    const buy: string[] = [];
    for (const [key, qty] of need) {
      const have = Math.min(qty, pantryAmount(pantry, key));
      if (have > 0) uses.push({ productKey: key, amount: have });
      if (have < qty) buy.push(key);
      const product = catalog.products.get(key)!;
      total += usedCost(product, qty, catalog) ?? 0;
      covered += usedCost(product, have, catalog) ?? 0;
      shares += have / qty;
    }
    if (uses.length === 0) continue;
    // Unpriced Products can't be weighted by cost; fall back to an even share each.
    const coverage = total > 0 ? covered / total : shares / need.size;
    uses.sort((a, b) => a.productKey.localeCompare(b.productKey));
    buy.sort((a, b) => a.localeCompare(b));
    out.push({ recipeId: recipe.id, coverage, uses, buy });
  }
  return out.sort((a, b) => b.coverage - a.coverage);
}

// ── Reviews ─────────────────────────────────────────────────────────────────

/** One Member's Review of a Recipe: 1 to 5 stars and an optional comment. At most one per Member and Recipe. */
export interface Review {
  id: string;
  /** The Recipe's id; original spreadsheet Recipes have no record, so this needn't match one. */
  recipeId: string;
  /** The reviewer's account. */
  userId: string;
  /** Whole stars, 1 to 5. */
  stars: number;
  comment: string | null;
  /** ISO timestamps. */
  createdAt: string;
  updatedAt: string;
}

/** A Recipe's average stars and number of Reviews. */
export interface ReviewSummary {
  average: number;
  count: number;
}

/** Recipe id → its review summary. Recipes with no Reviews aren't in it. */
export function reviewSummaries(reviews: readonly Review[]): Map<string, ReviewSummary> {
  const totals = new Map<string, { stars: number; count: number }>();
  for (const r of reviews) {
    const t = totals.get(r.recipeId) ?? { stars: 0, count: 0 };
    totals.set(r.recipeId, { stars: t.stars + r.stars, count: t.count + 1 });
  }
  return new Map([...totals].map(([id, t]) => [id, { average: t.stars / t.count, count: t.count }]));
}

/** A Recipe's Reviews, newest first (by when each was first written). */
export function recipeReviews(reviews: readonly Review[], recipeId: string): Review[] {
  return reviews.filter((r) => r.recipeId === recipeId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Who is acting, for review permissions: the signed-in account (an `Account` fits). `role` is null
 * when they're no longer on the invite list; the whole thing is null when nobody is signed in.
 */
export type ReviewActor = { userId: string; role: "admin" | "editor" | "viewer" | null } | null;

/** Only the reviewer can change their Review (stars and comment). */
export function canEditReview(member: ReviewActor, review: Pick<Review, "userId">): boolean {
  return member?.role != null && member.userId === review.userId;
}

/** The reviewer can delete their Review; Editors and Admins can delete any Review. */
export function canDeleteReview(member: ReviewActor, review: Pick<Review, "userId">): boolean {
  return canEditReview(member, review) || member?.role === "editor" || member?.role === "admin";
}

/**
 * Compares Recipe ids for sorting by Reviews: best average first, then more Reviews, then
 * Recipes with no Reviews. Otherwise equal Recipes keep their order.
 */
export function byReviews(summaries: ReadonlyMap<string, ReviewSummary>): (a: string, b: string) => number {
  return (a, b) => {
    const x = summaries.get(a);
    const y = summaries.get(b);
    if (!x || !y) return (x ? 0 : 1) - (y ? 0 : 1);
    return y.average - x.average || y.count - x.count;
  };
}

// ── Recipe permissions ──────────────────────────────────────────────────────

/**
 * Whether a Member may edit, duplicate or delete a Recipe. Editors and Admins may change any
 * Recipe, including the originals (no Author); any other Member only the Recipes they authored.
 * Nobody signed in, or someone taken off the invite list, may change none. The database's
 * row-level security enforces the same rule. `member` is who is acting, as for Reviews.
 */
export function canEditRecipe(member: ReviewActor, recipe: { authorId: string | null }): boolean {
  if (member?.role === "editor" || member?.role === "admin") return true;
  return member?.role != null && recipe.authorId != null && recipe.authorId === member.userId;
}

/** Whether a Member may set or remove a Recipe's Main Photo: whoever may edit the Recipe. */
export function canSetMainPhoto(member: ReviewActor, recipe: { authorId: string | null }): boolean {
  return canEditRecipe(member, recipe);
}

// ── Review photos ───────────────────────────────────────────────────────────

/**
 * A photo a Member attached to their own Review, as a small JPEG data URL. The reviewer adds and
 * removes photos on their Review (canEditReview); Editors and Admins can also delete any of them
 * (canDeleteReview). Deleting a Review deletes its photos.
 */
export interface ReviewPhoto {
  id: string;
  reviewId: string;
  dataUrl: string;
  /** ISO timestamp. */
  createdAt: string;
}

/** A Recipe's Review photos for its gallery, newest first, each with the Review it belongs to. */
export function reviewGallery(
  reviews: readonly Review[],
  photos: readonly ReviewPhoto[],
  recipeId: string,
): { photo: ReviewPhoto; review: Review }[] {
  const byId = new Map(reviews.filter((r) => r.recipeId === recipeId).map((r) => [r.id, r]));
  return photos
    .flatMap((photo) => {
      const review = byId.get(photo.reviewId);
      return review ? [{ photo, review }] : [];
    })
    .sort((a, b) => b.photo.createdAt.localeCompare(a.photo.createdAt));
}
