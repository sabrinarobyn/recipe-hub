// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AppDataProvider, seed, useApp } from "../lib/store";
import { RecipeEditor } from "./RecipeEditor";
import type { Recipe } from "../types";

let root: Root, app: ReturnType<typeof useApp>;
const onSaved = vi.fn();
const recipe = seed.recipes.find((r) => r.lines.some((l) => l.kind === "product"))!;
function Screen({ r }: { r: Recipe | null }) {
  app = useApp();
  return <RecipeEditor recipe={r} onClose={() => {}} onSaved={onSaved} notify={() => {}} />;
}
async function mount(r: Recipe | null) {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root.render(
      <AppDataProvider>
        <Screen r={r} />
      </AppDataProvider>,
    ),
  );
}
const button = (name: string | RegExp) =>
  [...document.querySelectorAll("button")].find((b) => (typeof name === "string" ? b.textContent?.trim() === name : name.test(b.getAttribute("aria-label") ?? b.textContent ?? "")))!;
const click = async (name: string | RegExp) => act(async () => button(name).click());
const type = async (el: Element, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  onSaved.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

test("one ingredient opens at a time, and Already have it saves as a pantry basic", async () => {
  await mount(recipe);
  const first = recipe.lines.find((l) => l.kind === "product")!;
  await click(new RegExp(`^Change ${first.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  expect(document.querySelectorAll(".re-open")).toHaveLength(1);
  await click("Already have it");
  await click("Save recipe");
  const saved = onSaved.mock.calls[0][0] as Recipe;
  expect(saved.lines.find((l) => l.id === first.id)?.kind).toBe("basic");
  expect(app.data.recipeEdits[recipe.id]?.lines.find((l) => l.id === first.id)?.kind).toBe("basic");
});

test("serves changes with the plus, and a typed next ingredient is added", async () => {
  await mount(recipe);
  const before = recipe.servings ?? 4;
  await click(/^One more$/);
  const next = document.querySelector("#recipe-next-line")!;
  await type(next, "2 eggs");
  await act(async () => next.closest("form")!.requestSubmit());
  await click("Save recipe");
  const saved = onSaved.mock.calls[0][0] as Recipe;
  expect(saved.servings).toBe(before + 1);
  expect(saved.lines.at(-1)?.text).toBe("2 eggs");
});

test("a new recipe needs a name", async () => {
  await mount(null);
  await click("Add recipe");
  expect(onSaved).not.toHaveBeenCalled();
  expect(document.querySelector("[role=alert]")?.textContent).toMatch(/name/);
});
