// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { addToPantry, buildPantry, pantryAmount } from "../lib/kitchen";
import { AppDataProvider, useApp } from "../lib/store";
import { PantryView } from "./PantryView";

let root: Root, app: ReturnType<typeof useApp>;
const open = { notify: vi.fn(), goTo: vi.fn(), editRecipe: vi.fn(), recipe: vi.fn(), addToPlan: vi.fn(), changeMeal: vi.fn(), cook: vi.fn() };
function Screen() {
  app = useApp();
  return <PantryView open={open} />;
}
const button = (label: string | RegExp) =>
  [...document.querySelectorAll("button")].find((b) => {
    const name = b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
    return typeof label === "string" ? name === label : label.test(name);
  })!;
const click = async (label: string | RegExp) => act(async () => button(label).click());

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root.render(
      <AppDataProvider>
        <Screen />
      </AppDataProvider>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

test("tap an amount to change it with + and −, and All gone clears it", async () => {
  const key = app.catalog.productList.find((p) => p.unit === "g" && p.packSize === 200)!.key;
  await act(async () => app.actions.updatePantry((h) => addToPantry(h, key, 200, "2026-12-17")));
  const left = () => pantryAmount(buildPantry(app.data.pantry), key);
  await click(/Change it$/);
  await click(/ more$/);
  expect(left()).toBe(210);
  await click(/ less$/);
  await click(/ less$/);
  expect(left()).toBe(190);
  await click("All gone");
  expect(left()).toBe(0);
  expect(document.querySelectorAll(".pn-items li")).toHaveLength(0);
});
