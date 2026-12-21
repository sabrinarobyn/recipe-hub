// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AppDataProvider, useApp } from "../lib/store";
import type { Review } from "../lib/kitchen";
import { WeeklyReview } from "./WeeklyReview";

const save = vi.fn(async () => {});
let reviews: Review[] = [];
vi.mock("./Reviews", () => ({
  useReviews: () => ({ enabled: true, reviews, me: { userId: "u1", role: "editor" }, save, summaries: new Map() }),
}));

const week = "2026-12-14";
const pie = "5-veg-mince-freezer-base";
let root: Root;
let app: ReturnType<typeof useApp>;
const open = { notify: vi.fn(), goTo: vi.fn(), editRecipe: vi.fn(), recipe: vi.fn(), addToPlan: vi.fn(), changeMeal: vi.fn(), cook: vi.fn() };

function Screen() {
  app = useApp();
  return <WeeklyReview open={open} week={week} setWeek={vi.fn()} onClose={vi.fn()} />;
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T18:00:00+02:00"));
  localStorage.clear();
  save.mockClear();
  open.addToPlan.mockClear();
  reviews = [];
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<AppDataProvider><Screen /></AppDataProvider>));
  await act(async () => app.actions.addToPlan({ id: "m1", recipeId: pie, date: week, slot: "dinner", batches: 1 }));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const button = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

test("stars save to the person's one review of the recipe", async () => {
  await act(async () => button("4 of 5").click());
  expect(save).toHaveBeenCalledWith({ recipeId: pie, stars: 4, comment: null });
});

test("typing a note saves it with the stars", async () => {
  reviews = [{ id: "r1", recipeId: pie, userId: "u1", stars: 4, comment: null, createdAt: "", updatedAt: "" } as Review];
  await act(async () => root.render(<AppDataProvider><Screen /></AppDataProvider>));
  const input = document.querySelector<HTMLInputElement>(".rv-comment input")!;
  await act(async () => input.focus());
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(input, "More garlic");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => input.blur());
  expect(save).toHaveBeenCalledWith({ recipeId: pie, stars: 4, comment: "More garlic" });
});

test("an existing review shows its stars and keeps its comment when the stars change", async () => {
  reviews = [{ id: "r1", recipeId: pie, userId: "u1", stars: 2, comment: "Less salt", createdAt: "", updatedAt: "" } as Review];
  await act(async () => root.render(<AppDataProvider><Screen /></AppDataProvider>));
  expect(button("2 of 5").getAttribute("aria-pressed")).toBe("true");
  expect(button("3 of 5").getAttribute("aria-pressed")).toBe("false");
  await act(async () => button("5 of 5").click());
  expect(save).toHaveBeenCalledWith({ recipeId: pie, stars: 5, comment: "Less salt" });
});

test("next week's empty day offers to add a dinner there", async () => {
  await act(async () => app.actions.addToPlan({ id: "n1", recipeId: pie, date: "2026-12-22", slot: "dinner", batches: 1 }));
  const add = [...document.querySelectorAll("button")].find((b) => b.textContent === "Add one")!;
  await act(async () => add.click());
  expect(open.addToPlan).toHaveBeenCalledWith(null, "2026-12-21", undefined, "dinner");
});
