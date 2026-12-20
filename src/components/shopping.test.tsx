// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AppDataProvider, seed, useApp } from "../lib/store";
import { readBackup } from "../lib/storage";
import { parseCsv } from "../lib/csv";
import { buildPantry, pantryAmount } from "../lib/kitchen";
import { ShoppingListView } from "./ShoppingListView";
import { RecipeDetail } from "./RecipeDetail";
import { PlanView } from "./PlanView";
import { RecipesView } from "./RecipesView";

const week = "2026-12-14";
const meal = { id: "meal", recipeId: "5-veg-mince-freezer-base", date: week, slot: "dinner", batches: 1 } as const;
let root: Root;
let app: ReturnType<typeof useApp>;

function Screens() {
  app = useApp();
  const open = { notify: vi.fn(), goTo: vi.fn(), editRecipe: vi.fn(), recipe: vi.fn(), addToPlan: vi.fn() };
  const props = { open, week, setWeek: vi.fn() };
  return (
    <>
      <PlanView {...props} />
      {app.data.recipeEdits[meal.recipeId] && <RecipeDetail id={meal.recipeId} open={open} onClose={vi.fn()} />}
      <ShoppingListView {...props} />
    </>
  );
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<AppDataProvider><Screens /></AppDataProvider>));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const toggle = () => document.querySelector<HTMLButtonElement>(".wk-cook")!;
const click = (el: HTMLElement) => act(async () => el.click());

const showDetails = () => click([...document.querySelectorAll("button")].find((el) => el.textContent === "Show details")!);

test("a new Planned Meal needs a fresh Got once the earlier packs have been used", async () => {
  const checkbox = () => document.querySelector<HTMLInputElement>("#got-baby_marrows")!;
  const stock = () => pantryAmount(buildPantry(app.data.pantry), "baby_marrows");
  await act(async () => app.actions.addToPlan(meal));
  await showDetails();
  await click(checkbox());
  expect(stock()).toBe(350);
  await click(toggle());
  expect(stock()).toBe(35);
  expect(checkbox()).toBeNull();
  await act(async () => app.actions.addToPlan({ ...meal, id: "second", date: "2026-12-15" }));
  expect(checkbox().checked).toBe(false);
  expect(checkbox().closest("li")?.textContent).toContain("buy 280 g");
  await click(checkbox());
  expect(stock()).toBe(385);
  expect(checkbox().checked).toBe(true);
  await click(checkbox());
  expect(stock()).toBe(35);
  await click(checkbox());
  expect(stock()).toBe(385);
  await click([...document.querySelectorAll("button")].find((el) => el.textContent === "Untick all")!);
  expect(stock()).toBe(35);
  await click(toggle());
  expect(stock()).toBe(350);
  expect(checkbox().checked).toBe(false);
});

test("Cooked works without tracked products and survives a backup round trip", async () => {
  const recipe = { ...seed.recipes[0], lines: [{ id: "x", text: "unlisted ingredient", kind: "missing" as const }] };
  await act(async () => {
    app.actions.saveRecipe(recipe);
    app.actions.addToPlan({ ...meal, recipeId: recipe.id });
  });
  await showDetails();
  await click(toggle());
  expect(toggle().getAttribute("aria-pressed")).toBe("true");
  expect(document.querySelector(".view.sh")!.textContent).not.toContain("unlisted ingredient");
  expect(buildPantry(app.data.pantry).size).toBe(0);
  expect(readBackup(app.data)?.personal.pantry).toEqual(app.data.pantry);
  await click(toggle());
  expect(document.querySelector(".view.sh")!.textContent).toContain("unlisted ingredient");
  expect(app.data.pantry).toEqual([]);
});

const productKey = "baby_marrows";
const recipe = {
  ...seed.recipes[0], id: meal.recipeId,
  lines: [{ id: "one", kind: "product" as const, text: "baby marrows", productKey, qty: 315 }],
};

test("a missing Checkers price stays unknown across the plan, recipe and shopping list", async () => {
  await act(async () => {
    app.actions.saveRecipe(recipe);
    app.actions.addToPlan(meal);
    app.actions.updateCheckersPrice(productKey, null, week);
    app.actions.setStore("checkers");
  });
  expect(document.querySelector(".sh-aisle-cost")?.textContent).toBe("–");
  expect(document.querySelector(".compare")!.textContent).toContain("Some prices are missing");
  expect(document.querySelector(".rc-costs")!.textContent).not.toContain("Cheaper");
  expect(document.querySelector(".rc-costs .is-current .num")!.textContent).toBe("–");
  const summary = document.querySelectorAll(".wk-summary .wk-summary-value");
  expect(summary[1].textContent).toBe("–");
  expect(summary[2].textContent).toBe("–");
  await act(async () => app.actions.updateCheckersPrice(productKey, 0, week));
  expect(summary[1].textContent).toBe("R 0.00");
  expect(document.querySelector(".sh-aisle-cost")?.textContent).toBe("R 0.00");
  expect(document.querySelector(".rc-costs .is-current")!.textContent).toContain("Cheaper");
});

test.each([null, 35])("a matched Checkers offer with no pack size and price %s cannot complete a basket", async (price) => {
  const product = app.catalog.products.get(productKey)!;
  await act(async () => {
    app.actions.saveRecipe(recipe);
    app.actions.addToPlan(meal);
    app.actions.saveProduct({ ...product, checkers: { ...product.checkers!, price, packSize: null } }, productKey);
  });
  const compare = document.querySelector(".compare")!;
  expect(compare.textContent).not.toContain("Cheapest of each");
  expect(compare.textContent).toContain("Some prices are missing");
  expect(compare.querySelectorAll("dd")[1].textContent).toBe("–");
  expect(document.querySelector(".rc-costs")!.textContent).not.toContain("Cheaper");
});

async function exportedList() {
  let output = "";
  vi.stubGlobal("claude", { use: async () => ({
    save: async ({ data }: { data: string }) => { output = data; },
  }) });
  await click([...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "CSV")!);
  return parseCsv(output);
}

test("a second pie uses the 280 g left after cooking, and undo restores the current Got", async () => {
  const pie = { ...meal, recipeId: "easy-chicken-pie" };
  const checkbox = () => document.querySelector<HTMLInputElement>("#got-baby_marrows")!;
  await act(async () => app.actions.addToPlan(pie));
  await showDetails();
  await click(checkbox());
  await click(toggle());
  await act(async () => app.actions.addToPlan({ ...pie, id: "second" }));
  expect(checkbox().closest("li")?.textContent).toContain("covered by your Pantry (280 g there)");
  const rows = await exportedList();
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.some((row) => row.Product === "Baby Marrows 350 g")).toBe(false);
  await click(document.querySelector<HTMLButtonElement>('.wk-cook[aria-pressed="true"]')!);
  expect(checkbox().checked).toBe(true);
  expect(pantryAmount(buildPantry(app.data.pantry), productKey)).toBe(350);
});

test("a missing Woolworths shelf price cannot win a shelf comparison, but the regular price is still usable", async () => {
  await act(async () => {
    app.actions.saveRecipe(recipe);
    app.actions.addToPlan(meal);
    app.actions.updatePrice(productKey, "today", null, week);
  });
  const compare = () => document.querySelector(".compare")!.textContent;
  expect(compare()).not.toContain("Cheapest of each");
  expect(compare()).toContain("Some prices are missing");
  expect(document.querySelector(".rc-costs")!.textContent).not.toContain("Cheaper");
  await act(async () => app.actions.setPriceBasis("regular"));
  expect(compare()).toContain("Cheapest of each");
  expect(compare()).toContain("R 32.99");
});

test("a missing Checkers pack size leaves pack count and cost blank in the CSV", async () => {
  const product = app.catalog.products.get(productKey)!;
  await act(async () => {
    app.actions.saveRecipe(recipe);
    app.actions.addToPlan(meal);
    app.actions.saveProduct({ ...product, checkers: { ...product.checkers!, packSize: null } }, productKey);
    app.actions.setStore("checkers");
  });
  expect(await exportedList()).toMatchObject([{ Store: "Checkers", Needed: "315 g", Packs: "", "Cost (R)": "" }]);
});

test("the full Checkers average excludes Recipes that need Woolworths fallback prices", async () => {
  await act(async () => app.actions.setStore("checkers"));
  const open = { notify: vi.fn(), goTo: vi.fn(), editRecipe: vi.fn(), recipe: vi.fn(), addToPlan: vi.fn() };
  await act(async () => root.render(<AppDataProvider><RecipesView open={open} /></AppDataProvider>));
  // Of 65 costable bundled Recipes, 52 have a Checkers match for every Product.
  expect(document.querySelector(".rl-lede")?.textContent).toContain("full Checkers prices R 129.41");
});
