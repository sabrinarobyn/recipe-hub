// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { loadRecipeInbox } from "../lib/supabase";
import { EmailRecipe } from "./EmailRecipe";

vi.mock("../lib/supabase", () => ({ supabaseConfigured: true, loadRecipeInbox: vi.fn() }));
const account = { email: "sam@example.com", role: "viewer", userId: "u1" };
vi.mock("../lib/store", () => ({ useApp: () => ({ account }) }));

let root: Root;
const notify = vi.fn();
const mount = async () => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<EmailRecipe notify={notify} />));
};

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

test("offers the inbox address and says which email to send from", async () => {
  vi.mocked(loadRecipeInbox).mockResolvedValue("kitchen+recipes@example.com");
  await mount();
  expect(document.querySelector("a")?.getAttribute("href")).toMatch(/^mailto:kitchen%2Brecipes@example\.com/);
  expect(document.body.textContent).toContain("kitchen+recipes@example.com");
  expect(document.body.textContent).toContain("from sam@example.com");
});

test.each([
  ["no address is set", () => Promise.resolve(null)],
  ["the address can't be loaded", () => Promise.reject(new Error("offline"))],
])("shows nothing when %s", async (_, load) => {
  vi.mocked(loadRecipeInbox).mockImplementation(load);
  await mount();
  expect(document.body.textContent).toBe("");
});
