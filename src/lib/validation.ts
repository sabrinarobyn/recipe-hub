import { weekStart } from "./dates";
import type { UserData } from "../types";
import type { Photos } from "./photos";

type Fields = Record<string, unknown>;
const record = (v: unknown): v is Fields => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === "string";
const id = (v: unknown): v is string => text(v) && !!v.trim() && !["__proto__", "constructor", "prototype"].includes(v);
export { id as validId };
const amount = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0;
const optionalAmount = (v: unknown) => v === null || amount(v);
const size = (v: unknown) => v === null || (amount(v) && v !== 0);
const date = (v: unknown): v is string =>
  text(v) && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
const monday = (v: unknown) => date(v) && weekStart(v) === v;
const strings = (v: unknown) => Array.isArray(v) && v.every(id);

function rows(v: unknown, valid: (row: Fields) => boolean) {
  if (!Array.isArray(v)) return false;
  const seen = new Set<string>();
  for (const row of v) {
    if (!record(row) || !id(row.id) || seen.has(row.id) || !valid(row)) return false;
    seen.add(row.id);
  }
  return true;
}

function edits(v: unknown, valid: (row: Fields, key: string) => boolean) {
  return record(v) && Object.entries(v).every(([k, row]) => id(k) && (row === null || (record(row) && valid(row, k))));
}

function recipe(r: Fields, key: string) {
  return r.id === key && text(r.name) && text(r.category) && text(r.notes) && text(r.yield) && text(r.link)
    && (r.servings === undefined || size(r.servings))
    && rows(r.lines, (l) =>
      text(l.text) && ["product", "recipe", "missing", "basic"].some((kind) => l.kind === kind)
      && (l.productKey === undefined || id(l.productKey)) && (l.recipeId === undefined || id(l.recipeId))
      && (l.qty === undefined || l.qty === null || amount(l.qty)) && (l.substitute === undefined || typeof l.substitute === "boolean")
      && (l.note === undefined || text(l.note)));
}

/** Excel may export a South African date in day/month/year order. */
export function priceChecked(value: unknown): string | null {
  if (date(value)) return value;
  if (typeof value !== "string") return null;
  // Earlier CSV imports stored spreadsheet display dates verbatim.
  const yearFirst = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(value);
  const dayFirst = /^(\d{1,2})([/-])(\d{1,2})\2(\d{2}|\d{4})$/.exec(value);
  if (!yearFirst && !dayFirst) return null;
  const [, year, month, day] = yearFirst ?? ["", dayFirst![4], dayFirst![3], dayFirst![1]];
  const iso = [year.length === 2 ? "20" + year : year, month.padStart(2, "0"), day.padStart(2, "0")].join("-");
  return date(iso) ? iso : null;
}

export function validProduct(p: unknown, key: string) {
  if (!record(p) || !id(key)) return false;
  const c = p.checkers;
  const n = p.nutrition;
  return p.key === key && text(p.name) && optionalAmount(p.today) && optionalAmount(p.regular) && size(p.packSize)
    && text(p.unit) && text(p.note) && text(p.link) && text(p.section) && priceChecked(p.updated) != null
    && (p.gramsPerUnit === undefined || optionalAmount(p.gramsPerUnit))
    && (n == null || (record(n) && [n.kcal, n.protein, n.carbs, n.fat, n.fibre].every(amount)))
    && (c == null || (record(c) && text(c.name) && size(c.packSize) && optionalAmount(c.price) && optionalAmount(c.regular)
      && text(c.link) && text(c.note) && date(c.updated) && (c.match === "same" || c.match === "similar" || c.match === "none")));
}

function weekList(l: unknown) {
  return record(l) && strings(l.got) && (l.buyAnyway === undefined || strings(l.buyAnyway))
    && (l.have === undefined || strings(l.have)) && rows(l.extras, (e) => text(e.text) && optionalAmount(e.price));
}

function pantryEvent(e: Fields) {
  if (e.kind === "cooked" && e.marker === true) {
    return date(e.at) && id(e.meal) && e.productKey === undefined && e.amount === undefined;
  }
  if (!date(e.at) || !id(e.productKey) || !amount(e.amount)) return false;
  switch (e.kind) {
    case "got": return monday(e.week);
    case "cooked": return id(e.meal);
    case "added":
    case "correction": return true;
    default: return false;
  }
}

export function validPhotos(v: unknown): v is Photos {
  return record(v) && Object.entries(v).every(([key, url]) =>
    id(key) && text(url) && url.length <= 400000 && /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(url));
}

export function validData(d: Fields): d is Fields & UserData {
  const s = d.settings;
  return d.v === 1 && record(s) && (s.priceBasis === "today" || s.priceBasis === "regular")
    && (s.store === undefined || s.store === "woolworths" || s.store === "checkers")
    && edits(d.recipeEdits, recipe) && edits(d.productEdits, validProduct) && strings(d.categories)
    && rows(d.plan, (m) => date(m.date) && id(m.recipeId) && amount(m.batches) && m.batches !== 0
      && ["breakfast", "lunch", "dinner", "extras"].some((slot) => m.slot === slot))
    && record(d.lists) && Object.entries(d.lists).every(([week, l]) => monday(week) && weekList(l))
    && rows(d.pantry, pantryEvent);
}
