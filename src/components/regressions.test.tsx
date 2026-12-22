// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AppDataProvider, seed, useApp } from "../lib/store";
import { emptyUserData, pickPersonal } from "../lib/storage";
import { connectSupabase, type Account } from "../lib/supabase";
import { guessQty } from "../lib/guess";
import { PricesView } from "./PricesView";

vi.mock("../lib/supabase", async importOriginal => ({
  ...await importOriginal<typeof import("../lib/supabase")>(),
  connectSupabase: vi.fn(),
}));

let root: Root;
let app: ReturnType<typeof useApp>;
function Screen({ prices = false }) {
  app = useApp();
  if (!prices) return null;
  return <PricesView open={{
    notify: vi.fn(), goTo: vi.fn(), editRecipe: vi.fn(), recipe: vi.fn(),
    addToPlan: vi.fn(), changeMeal: vi.fn(), cook: vi.fn(),
  }} />;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  sessionStorage.clear();
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("R1 saving one editor's changes must not delete a concurrent insert", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const actual = await vi.importActual<typeof import("../lib/supabase")>("../lib/supabase");
  const account: Account = { userId: "alice", email: "alice@example.test", role: "editor" };
  const callbacks: Record<string, (event: unknown) => void> = {};
  const deletes: string[] = [];
  const upserts: string[] = [];
  const client = {
    channel: () => ({
      on(_: string, filter: { table: string }, cb: (event: unknown) => void) {
        callbacks[filter.table] = cb;
        return this;
      },
      subscribe() { return this; },
    }),
    removeChannel() {},
    from(table: string) {
      return {
        upsert: async (rows: { id: string }[]) => {
          if (table === "recipes") upserts.push(...rows.map(row => row.id));
          return {};
        },
        delete: () => ({
          in: async (_: string, ids: string[]) => {
            if (table === "recipes") deletes.push(...ids);
            return {};
          },
        }),
      };
    },
  };
  const remote = await actual.connectSupabase(account, client as unknown as SupabaseClient);
  vi.mocked(connectSupabase).mockResolvedValue({
    ...remote,
    loadBook: async () => ({ productEdits: {}, recipeEdits: {}, categories: [] }),
    loadPhotos: async () => ({}),
    loadPersonal: async () => pickPersonal(emptyUserData()),
  });
  await act(async () => root.render(<AppDataProvider account={account}><Screen /></AppDataProvider>));
  expect(app.sync.book).toBe("live");
  await act(async () => app.actions.saveRecipe({ ...seed.recipes[0], id: "alice-recipe" }));
  await act(async () => callbacks.recipes({
    eventType: "INSERT",
    new: { id: "bob-recipe", body: { ...seed.recipes[1], id: "bob-recipe" }, author_id: "bob", deleted: false },
  }));
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(upserts).toContain("alice-recipe");
  expect(deletes).not.toContain("bob-recipe");
});

test("R4 a price-only CSV keeps Checkers pack and match", async () => {
  await act(async () => root.render(<AppDataProvider><Screen prices /></AppDataProvider>));
  const old = app.catalog.products.get("baby_marrows")!.checkers!;
  const input = document.querySelector("#price-import")!;
  const text = async () => "Key,Checkers price (R)\nbaby_marrows,36";
  Object.defineProperty(input, "files", { value: [{ text }] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(app.data.productEdits.baby_marrows?.checkers).toMatchObject({
    price: 36, packSize: old.packSize, match: old.match,
  });
});

test("R10 the whole fraction is the quantity", () => {
  expect(guessQty("1/2 kg potatoes", "g")).toBe(500);
});

const alice: Account = { userId: "alice", email: "alice@example.test", role: "editor" };
const empty = () => ({ productEdits: {}, recipeEdits: {}, categories: [] });
const first = { ...seed.recipes[0], id: "alice-recipe" };
const other = { ...seed.recipes[1], id: "bob-recipe" };

async function shared(role: Account["role"] = "editor") {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const actual = await vi.importActual<typeof import("../lib/supabase")>("../lib/supabase");
  const account = { ...alice, role };
  const remote = await actual.connectSupabase(account, {} as SupabaseClient);
  const saveBook = vi.fn(remote.saveBook).mockResolvedValue(undefined);
  const setPhoto = vi.fn(remote.setPhoto).mockResolvedValue(undefined);
  const loadBook = vi.fn(remote.loadBook).mockResolvedValue(empty());
  vi.mocked(connectSupabase).mockResolvedValue({
    ...remote, saveBook, loadBook, setPhoto,
    loadPersonal: async () => pickPersonal(emptyUserData()), loadPhotos: async () => ({}),
    onBook: () => () => {}, onPhotos: () => () => {},
  });
  const mount = () => act(async () => root.render(<AppDataProvider account={account}><Screen /></AppDataProvider>));
  return { saveBook, loadBook, mount, setPhoto };
}

test("shared edits stay disabled until the first book arrives", async () => {
  const { loadBook, mount, saveBook } = await shared();
  let finish!: () => void;
  loadBook.mockReturnValue(new Promise(resolve => {
    finish = () => resolve({ ...empty(), recipeEdits: { [other.id]: other } });
  }));
  await mount();
  expect(app.canAddRecipes).toBe(false);
  await act(async () => app.actions.saveRecipe(first));
  await act(async () => finish());
  expect(app.catalog.recipes.has(other.id)).toBe(true);
  expect(app.canAddRecipes).toBe(true);
  expect(saveBook).not.toHaveBeenCalled();
});

test.each([false, true])("recover pending changes on reload after a rejected save = %s", async (reject) => {
  const { mount, loadBook, saveBook } = await shared();
  await mount();
  await act(async () => app.actions.saveRecipe(first));
  if (reject) {
    saveBook.mockRejectedValueOnce(new Error("try later"));
    await act(async () => { await vi.advanceTimersByTimeAsync(710); });
    expect(app.sync.book).toBe("error");
  }
  await act(async () => root.unmount());
  root = createRoot(document.body.appendChild(document.createElement("div")));
  loadBook.mockResolvedValue({ ...empty(), recipeEdits: { [other.id]: other } });
  await mount();
  expect(app.data.recipeEdits).toMatchObject({ [first.id]: first, [other.id]: other });
  await act(async () => { await vi.advanceTimersByTimeAsync(710); });
  expect(saveBook.mock.calls.at(-1)?.[0].recipeEdits).toHaveProperty(first.id);
  expect(Object.keys(localStorage).filter(k => k.includes("book-pending"))).toHaveLength(0);
});

test("a viewer's first photo waits for their new recipe", async () => {
  const { mount, setPhoto, saveBook } = await shared("viewer");
  await mount();
  let photo!: Promise<void>;
  await act(async () => {
    app.actions.saveRecipe(first);
    photo = app.actions.setPhoto(first.id, "data:image/jpeg;base64,/9j/AA==");
  });
  expect(setPhoto).not.toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(710); await photo; });
  expect(saveBook).toHaveBeenCalledTimes(1);
  expect(setPhoto).toHaveBeenCalledWith(first.id, expect.any(String));
});

test("invalid stock cannot replace a readable browser plan", async () => {
  const { saveLocal, loadLocal } = await import("../lib/storage");
  const data = emptyUserData();
  data.plan.push({ id: "meal", date: "2026-12-22", recipeId: first.id, slot: "lunch", batches: 1 });
  expect(saveLocal(data)).toBe(true);
  data.pantry.push({ kind: "added", id: "stock", productKey: "peas", amount: Infinity, at: "2026-12-22" });
  expect(saveLocal(data)).toBe(false);
  expect(loadLocal()?.plan).toEqual(data.plan);
});
