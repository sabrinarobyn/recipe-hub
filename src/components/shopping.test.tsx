// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AppDataProvider, seed, useApp } from "../lib/store";
import { readBackup } from "../lib/storage";
import { parseCsv } from "../lib/csv";
import { buildPantry, correctPantry, pantryAmount } from "../lib/kitchen";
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
  const open = { notify: vi.fn(), goTo: vi.fn(), editRecipe: vi.fn(), recipe: vi.fn(), addToPlan: vi.fn(), changeMeal: vi.fn(), cook: vi.fn() };
  const [selectedWeek, setWeek] = useState(week);
  const props = { open, week: selectedWeek, setWeek };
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

test.each([".sh-actions", ".receipt-progress"])("Untick all in %s preserves leftovers from Cooked meals", async (area) => {
  const stock = () => pantryAmount(buildPantry(app.data.pantry), "baby_marrows");
  await act(async () => app.actions.addToPlan(meal));
  await showDetails();
  await click(document.querySelector<HTMLInputElement>("#got-baby_marrows")!);
  await click(toggle());
  expect(stock()).toBe(35);

  await act(async () => app.actions.updateList(week, (list) => ({
    ...list, extras: [{ id: "soap", text: "Soap", price: 20 }],
  })));
  const soap = document.querySelector<HTMLInputElement>("#got-soap")!;
  await click(soap);
  expect(soap.checked).toBe(true);
  await click([...document.querySelectorAll<HTMLButtonElement>(`${area} button`)].find((b) => b.textContent === "Untick all")!);
  expect(soap.checked).toBe(false);
  expect(stock()).toBe(35);
  await click(toggle());
  expect(stock()).toBe(350);
  expect(document.querySelector<HTMLInputElement>("#got-baby_marrows")!.checked).toBe(true);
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

test("Recipe Detail rounds scaled quantities to full packs at each store", async () => {
  await act(async () => app.actions.saveRecipe(recipe));
  const step = (direction: "Fewer" | "More") =>
    click(document.querySelector<HTMLButtonElement>(`.rc-for [aria-label="${direction} batches"]`)!);
  const fullPacks = () => [...document.querySelectorAll(".rc-store span.num")].map((el) => el.textContent);
  const onePack = ["R 32.99 from scratch, in full packs", "R 34.99 from scratch, in full packs"];
  const twoPacks = ["R 65.98 from scratch, in full packs", "R 69.98 from scratch, in full packs"];

  expect(fullPacks()).toEqual(onePack);
  await step("Fewer"); // 157.5 g
  expect(document.querySelector(".rc-store.is-current strong")?.textContent).toBe("R 14.85");
  expect.soft(fullPacks()).toEqual(onePack);
  await step("More");
  await step("More"); // 472.5 g
  expect.soft(fullPacks()).toEqual(twoPacks);
  await step("More"); // 630 g
  expect(fullPacks()).toEqual(twoPacks);
});

test("scaled from-scratch costs use each store’s pack size and ignore Pantry stock", async () => {
  await act(async () => {
    app.actions.saveRecipe({ ...recipe, lines: [{ ...recipe.lines[0], qty: 250 }] });
    app.actions.updatePantry((history) => correctPantry(history, productKey, 500, week));
  });
  await click(document.querySelector<HTMLButtonElement>('.rc-for [aria-label="More batches"]')!);
  // 375 g needs two 350 g Woolworths packs but just one 400 g Checkers pack.
  const prices = () => [...document.querySelectorAll(".rc-store span.num")].map((el) => el.textContent);
  expect(prices()).toEqual(["R 65.98 from scratch, in full packs", "R 34.99 from scratch, in full packs"]);
  await act(async () => app.actions.updateCheckersPrice(productKey, null, week));
  expect(prices()[1]).toBe("– from scratch, in full packs");
  await act(async () => app.actions.updateCheckersPrice(productKey, 0, week));
  expect(prices()[1]).toBe("R 0.00 from scratch, in full packs");
});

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

test("an empty week can start with an extra and export it without meals", async () => {
  const text = document.querySelector<HTMLInputElement>("#extra-text");
  expect(text).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(text, "Soap");
    text!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click(document.querySelector<HTMLButtonElement>(".extra-form button")!);
  expect(document.querySelector(".sh-total strong")?.textContent).toBe("–");
  expect(document.querySelector(".compare")).toBeNull();
  await click([...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Copy list")!);
  expect(document.querySelector<HTMLTextAreaElement>("#list-text")?.value).toContain("☐ Soap");
  await click(document.querySelector<HTMLButtonElement>('.sh [aria-label="Close"]')!);
  expect(await exportedList()).toMatchObject([{ Section: "Extras", Product: "Soap", "Cost (R)": "" }]);
});

test("extras remain usable after removing the last Planned Meal", async () => {
  await act(async () => {
    app.actions.addToPlan(meal);
    app.actions.updateList(week, (list) => ({ ...list, extras: [{ id: "soap", text: "Soap", price: 20 }] }));
  });
  await act(async () => app.actions.removePlanEntries([meal.id]));
  expect(document.querySelector(".sh-total strong")?.textContent).toBe("R 20.00");
  const soap = () => document.querySelector<HTMLButtonElement>(".sh-pill")!;
  expect(soap().textContent).toContain("Soap");
  await click(soap());
  expect(soap().getAttribute("aria-pressed")).toBe("true");
  await click(soap());
  expect(soap().getAttribute("aria-pressed")).toBe("false");
  expect(app.data.pantry).toEqual([]);

  await click(document.querySelector<HTMLButtonElement>('.sh [aria-label="Next week"]')!);
  expect(document.querySelector(".sh")!.textContent).not.toContain("Soap");
  await click(document.querySelector<HTMLButtonElement>('.sh [aria-label="Previous week"]')!);
  await act(async () => root.unmount());
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<AppDataProvider><Screens /></AppDataProvider>));
  expect(soap().textContent).toContain("Soap");
  await act(async () => app.actions.addToPlan(meal));
  expect(document.querySelectorAll('[aria-label="Extras"] .sh-pill')).toHaveLength(1);
  await act(async () => app.actions.removePlanEntries([meal.id]));
  expect(await exportedList()).toMatchObject([{ Section: "Extras", Product: "Soap", "Cost (R)": "20.00" }]);
  await showDetails();
  await click(document.querySelector<HTMLInputElement>("#got-soap")!);
  await click(document.querySelector<HTMLButtonElement>('[aria-label="Remove Soap"]')!);
  expect(document.querySelector(".sh")!.textContent).not.toContain("Soap");
  expect(app.data.lists[week].got).not.toContain("soap");
});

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
  const open = { notify: vi.fn(), goTo: vi.fn(), editRecipe: vi.fn(), recipe: vi.fn(), addToPlan: vi.fn(), changeMeal: vi.fn(), cook: vi.fn() };
  await act(async () => root.render(<AppDataProvider><RecipesView open={open} /></AppDataProvider>));
  // Of 65 costable bundled Recipes, 52 have a Checkers match for every Product.
  expect(document.querySelector(".rl-lede")?.textContent).toContain("full Checkers prices R 129.41");
});

test("copied and CSV lists include missing and unresolved ingredients with quantity and recipe", async () => {
  const chutney = seed.recipes.find((item) => item.id === "tree-tomato-tamarillo-chutney")!;
  const problem = { id: "unmatched", kind: "product" as const, text: "2 chillies, chopped", note: "Chillies" };
  await act(async () => {
    app.actions.saveRecipe({ ...chutney, lines: [...chutney.lines, problem] });
    app.actions.addToPlan({ ...meal, recipeId: chutney.id });
  });
  await click([...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Copy list")!);
  const copied = document.querySelector<HTMLTextAreaElement>("#list-text")!.value;
  await click(document.querySelector<HTMLButtonElement>('.sh [aria-label="Close"]')!);
  const rows = await exportedList();
  for (const [section, text] of [["Not at Woolworths", "10–12 ripe tamarillos"], ["Not costed yet", problem.text]]) {
    expect(copied).toContain(section.toUpperCase());
    expect(copied).toContain(`${text} — ${chutney.name}`);
    expect(rows).toContainEqual(expect.objectContaining({
      Section: section, Needed: text, For: chutney.name, Packs: "", "Pack price (R)": "", "Cost (R)": "",
    }));
  }
});
