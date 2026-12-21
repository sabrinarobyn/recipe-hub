// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { reviewSummaries, type Review } from "../lib/kitchen";
import { AppDataProvider } from "../lib/store";
import { ReviewsContext, ReviewsSection } from "./Reviews";

let root: Root;
const save = vi.fn(async () => {});
const remove = vi.fn(async () => {});
const review = (id: string, userId: string, stars: number, comment: string | null): Review => ({
  id, recipeId: "curry", userId, stars, comment, createdAt: "2026-12-12T10:00:00Z", updatedAt: "2026-12-12T10:00:00Z",
});
async function mount(reviews: Review[], me: { userId: string; role: "viewer" | "editor" | null }) {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const value = {
    enabled: true, reviews, summaries: reviewSummaries(reviews), me, save, remove,
    photos: [], addPhoto: async () => {}, removePhoto: async () => {},
  };
  await act(async () =>
    root.render(
      <AppDataProvider>
        <ReviewsContext.Provider value={value}>
          <ReviewsSection recipeId="curry" notify={() => {}} />
        </ReviewsContext.Provider>
      </AppDataProvider>,
    ),
  );
}
const button = (label: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === label || b.getAttribute("aria-label") === label)!;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  save.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

test("the average heads the list, and a new review posts its stars and note", async () => {
  await mount([review("a", "thandi", 5, "Even better the next day."), review("b", "marc", 4, null)], { userId: "me", role: "viewer" });
  expect(document.querySelector(".reviews h2")!.textContent).toMatch(/^4[.,]5 from 2 reviews$/);
  expect(button("Post review").disabled).toBe(true);
  await act(async () => button("4 of 5").click());
  const note = document.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(note, "More ginger");
    note.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => button("Post review").click());
  expect(save).toHaveBeenCalledWith({ recipeId: "curry", stars: 4, comment: "More ginger" });
});

test("your own review shows in the list with Change it, not a second form", async () => {
  await mount([review("a", "me", 3, "Fine")], { userId: "me", role: "viewer" });
  expect(document.querySelector(".rc-review-form")).toBeNull();
  await act(async () => button("Change it").click());
  expect(document.querySelector(".rc-review-form h2")!.textContent).toBe("Your review");
});

test("someone not on the invite list sees reviews but no form", async () => {
  await mount([], { userId: "x", role: null });
  expect(document.querySelector(".rc-review-form")).toBeNull();
  expect(document.querySelector(".reviews h2")!.textContent).toBe("No reviews yet");
});
