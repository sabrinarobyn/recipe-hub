// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AppDataProvider, seed, useApp } from "../lib/store";
import { PlanView } from "./PlanView";
import { RecipeDetail } from "./RecipeDetail";
import { kcal } from "./Nutrition";
import { recipeNutrition } from "../lib/nutrition";

const open = { notify: vi.fn(), goTo: vi.fn(), editRecipe: vi.fn(), recipe: vi.fn(), addToPlan: vi.fn(), changeMeal: vi.fn(), cook: vi.fn() };
let root: Root;
let app: ReturnType<typeof useApp>;
function Read() { app = useApp(); return null; }
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

test("switching weeks disarms the old confirmation", async () => {
  const show = (week: string) => act(async () => root.render(<AppDataProvider>
    <Read /><PlanView open={open} week={week} setWeek={vi.fn()} />
  </AppDataProvider>));
  const dates = ["2026-12-14", "2026-12-21"];
  await show(dates[0]);
  await act(async () => {
    for (const date of dates) app.actions.addToPlan({ id: date, recipeId: seed.recipes[0].id, date, slot: "lunch", batches: 1 });
  });
  const clear = () => [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === "Clear week");
  await act(async () => clear()!.click());
  expect(document.body.textContent).toContain("Tap again to clear this week");
  await show(dates[1]);
  expect(document.body.textContent).not.toContain("Tap again to clear this week");
  await act(async () => clear()!.click());
  expect(app.data.plan).toHaveLength(2);
});

test("nutrition scales with the batch and opening another recipe resets the detail form", async () => {
  const show = (id: string) => act(async () => root.render(<AppDataProvider>
    <Read /><RecipeDetail id={id} open={open} onClose={vi.fn()} />
  </AppDataProvider>));
  const id = "5-veg-mince-freezer-base";
  await show(id);
  const n = recipeNutrition(app.catalog.recipes.get(id)!, app.catalog);
  const heading = () => document.querySelector(".rc-nutrition h2")!.textContent;
  const serving = heading();
  const step = (direction: string) => act(async () =>
    document.querySelector<HTMLButtonElement>('button[aria-label="' + direction + ' batches"]')!.click());
  const check = (times: number) => {
    expect(heading()).toBe(serving);
    expect(document.querySelector(".rc-nutrition")!.textContent).toContain(
      'Makes ' + n.servings! * times + ', ' + kcal(n.total.kcal * times) + ' in all.');
  };
  await step("Fewer");
  check(0.5);
  for (let i = 0; i < 3; i++) await step("More");
  check(2);
  const oldPage = document.querySelector(".rc-nutrition");
  await show(seed.recipes.find(r => r.id !== id)!.id);
  expect(oldPage?.isConnected).toBe(false);
  expect(document.querySelector(".rc-scale-note")).toBeNull();
});
