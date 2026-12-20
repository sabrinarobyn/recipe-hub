import { expect, test } from "vitest";
import seed from "../data/seed.json";
import { emptyUserData, normalize, readBackup } from "./storage";

const recipe = seed.recipes[0];
const product = seed.products[0];
const backup = {
  ...emptyUserData(),
  recipeEdits: { [recipe.id]: recipe },
  productEdits: { [product.key]: product },
  plan: [{ id: "meal", recipeId: recipe.id, slot: "dinner", date: "2026-12-14", batches: 1 }],
  photos: {},
};

test.each([null, {}, "invalid", [null], [{ ...recipe.lines[0], qty: "lots" }], [{ ...recipe.lines[0], kind: "other" }]].map((lines) => ({ lines })))(
  "rejects a backup containing malformed lines (%j) before restore", ({ lines }) => {
    expect(normalize({ ...backup, recipeEdits: { [recipe.id]: { ...recipe, lines } } })).toBeNull();
  },
);

test.each([
  { v: 1 },
  { ...backup, settings: { priceBasis: "weekly" } },
  { ...backup, plan: [{ ...backup.plan[0], batches: -1 }] },
  { ...backup, categories: [null] },
  { ...backup, productEdits: { [product.key]: { ...product, nutrition: { kcal: "1" } } } },
  { ...backup, lists: { "2026-12-14": { got: [], extras: [{ id: "e", text: "tea", price: "3" }] } } },
  { ...backup, pantry: [{ kind: "cooked", id: "c", at: "2026-12-14", productKey: "tea", amount: 1 }] },
  { ...backup, photos: { [recipe.id]: "bad photo" } },
].map((raw) => ({ raw })))("rejects invalid or incomplete files as a whole", ({ raw }) => {
  expect(readBackup(raw)).toBeNull();
});

test("a pre-Pantry backup separates private changes from recipes, prices and photos", () => {
  const { pantry, ...old } = backup;
  const parsed = readBackup(old)!;
  expect(parsed.personal).toEqual({ v: 1, settings: backup.settings, plan: backup.plan, lists: {}, pantry });
  expect(parsed.book).toEqual({ categories: [], productEdits: backup.productEdits, recipeEdits: backup.recipeEdits });
  expect(parsed.photos).toEqual({});
});

test("all bundled recipes and products round-trip as edits", () => {
  const data = {
    ...emptyUserData(),
    recipeEdits: Object.fromEntries(seed.recipes.map((r) => [r.id, r])),
    productEdits: Object.fromEntries(seed.products.map((p) => [p.key, p])),
  };
  expect(normalize(data)).toEqual(data);
});

test("a Cooked event must refer to a meal in the backup", () => {
  const event = { kind: "cooked", id: "cooked:ghost:carrots", meal: "ghost", productKey: "carrots", amount: 60, at: "2026-12-14" };
  expect(readBackup({ ...backup, pantry: [event] })).toBeNull();
  expect(readBackup({ ...backup, pantry: [{ ...event, meal: "meal", id: "cooked:meal:carrots" }] })).not.toBeNull();
});

test("existing zero unit weights and day-first Price Checked dates preserve a saved Plan", () => {
  const edit = { ...product, gramsPerUnit: 0, updated: "14/12/2026" };
  const data = { ...backup, productEdits: { [product.key]: edit } };
  expect(normalize(data)?.plan).toEqual(backup.plan);
  expect(readBackup(data)?.book.productEdits[product.key]?.updated).toBe("2026-12-14");
  expect(readBackup({ ...backup, productEdits: { [product.key]: { ...edit, updated: "31/02/2026" } } })).toBeNull();
});

test("a Cooked marker without a Product still requires a Planned Meal", () => {
  const marker = { kind: "cooked", marker: true, meal: "meal", id: "cooked-meal:meal", at: "2026-12-14" };
  const data = { ...backup, pantry: [marker] };
  expect(readBackup(data)?.personal.pantry).toEqual([marker]);
  expect(readBackup({ ...data, plan: [] })).toBeNull();
});
