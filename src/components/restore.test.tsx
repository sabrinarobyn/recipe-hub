// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AppDataProvider, seed, useApp } from "../lib/store";
import { emptyUserData, loadLocal, pickPersonal, type Personal } from "../lib/storage";
import { SettingsModal } from "./SettingsModal";

let root: Root;
let app: ReturnType<typeof useApp>;
let personal: Personal;
const notify = vi.fn();
const meal = { id: "meal", recipeId: seed.recipes[0].id, date: "2026-12-14", slot: "dinner", batches: 1 } as const;

function Screen() {
  app = useApp();
  return <SettingsModal onClose={() => {}} notify={notify} />;
}

async function mount() {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<AppDataProvider><Screen /></AppDataProvider>));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  notify.mockClear();
  personal = pickPersonal(emptyUserData());
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("a saved zero quantity does not wipe the rest of this browser's data on the next edit", async () => {
  await mount();
  const recipe = seed.recipes[0];
  await act(async () => {
    app.actions.addToPlan(meal);
    app.actions.saveRecipe({ ...recipe, lines: [{ ...recipe.lines[0], qty: 0 }] });
  });
  await act(async () => root.unmount());
  await mount();
  await act(async () => app.actions.setStore("checkers"));
  expect(loadLocal()?.plan).toEqual([meal]);
  expect(loadLocal()?.recipeEdits[recipe.id]?.lines[0].qty).toBe(0);
});

const writePhoto = vi.fn();

async function mountAccount() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const db = {
    doc: (path: string) => ({
      get: async () => ({ exists: true, data: () => path.endsWith("/personal") ? structuredClone(personal) : {} }),
      set: async (body: Personal) => { if (path.endsWith("/personal")) personal = structuredClone(body); },
      onSnapshot: () => () => {},
    }),
    collection: () => ({
      limit: () => ({ get: async () => ({ docs: [] }), onSnapshot: () => () => {} }),
      doc: () => ({ set: writePhoto }),
    }),
  };
  const user = { id: async () => "me", isOwner: async () => false, canEdit: async () => true };
  vi.stubGlobal("claude", { use: async (key: string) => key === "db" ? db : user });
  await mount();
  expect(app.sync.personal).toBe("account");
}

async function selectFile(data: unknown) {
  const input = document.querySelector<HTMLInputElement>("#backup-file")!;
  Object.defineProperty(input, "files", { value: [{ text: async () => JSON.stringify(data) }] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
}

test("restoring an empty backup replaces a stale account even when the local plan is already empty", async () => {
  await mountAccount();
  personal.plan = [meal];
  await selectFile(emptyUserData());
  const button = [...document.querySelectorAll("button")].find((b) => b.textContent === "Restore my personal data")!;
  await act(async () => button.click());
  await act(async () => { await vi.advanceTimersByTimeAsync(800); });
  expect(notify).toHaveBeenCalledWith("Restored your personal data");
  expect(personal.plan).toEqual([]);
});

test("retrying a shared restore uploads the photo that failed on the first attempt", async () => {
  await mountAccount();
  const photos = { [meal.recipeId]: "data:image/jpeg;base64,/9j/AA==" };
  const remote: Record<string, string> = {};
  writePhoto.mockRejectedValueOnce(new Error("Upload interrupted")).mockImplementation(async ({ url }) => {
    remote[meal.recipeId] = url;
  });
  async function restore() {
    let result!: Promise<boolean>;
    await act(async () => {
      result = app.actions.restoreBook({ categories: [], productEdits: {}, recipeEdits: {} }, photos).then(() => true, () => false);
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    return result;
  }
  expect(await restore()).toBe(false);
  expect(await restore()).toBe(true);
  expect(remote).toEqual(photos);
});

test("a full browser keeps the old Recipe Book and does not announce a successful restore", async () => {
  await mount();
  await act(async () => app.actions.addToPlan(meal));
  await selectFile({ ...emptyUserData(), categories: ["new"] });
  const storage = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Storage full", "QuotaExceededError");
  });
  const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === name)!;
  try {
    await act(async () => button("Restore recipe book").click());
    await act(async () => button("Tap again to replace the recipe book").click());
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("Couldn’t finish"));
    expect(app.data.categories).toEqual([]);
    expect(loadLocal()?.plan).toEqual([meal]);
  } finally {
    storage.mockRestore();
  }
  await act(async () => button("Restore recipe book").click());
  await act(async () => button("Tap again to replace the recipe book").click());
  expect(loadLocal()?.categories).toEqual(["new"]);
  expect(notify).toHaveBeenCalledWith("Restored the recipe book");
});

test("a failed local photo restore leaves the saved Recipe Book unchanged", async () => {
  await mount();
  await act(async () => app.actions.addToPlan(meal));
  vi.stubGlobal("indexedDB", { open() { throw new Error("blocked"); } });
  await act(async () => {
    await expect(app.actions.restoreBook({ categories: ["new"], recipeEdits: {}, productEdits: {} },
      { [meal.recipeId]: "data:image/jpeg;base64,/9j/AA==" })).rejects.toThrow();
  });
  expect(loadLocal()?.categories).toEqual([]);
  expect(app.data.categories).toEqual([]);
});

test("restoring the local Recipe Book from a second tab preserves the newer personal Plan", async () => {
  await mount();
  const staleTab = app;
  const otherRoot = root;
  try {
    await mount();
    const activeTab = app;
    await act(async () => app.actions.addToPlan(meal));
    expect(loadLocal()?.plan).toEqual([meal]);
    await act(async () => staleTab.actions.restoreBook({ recipeEdits: {}, productEdits: {}, categories: ["New book"] }));
    expect(loadLocal()?.categories).toEqual(["New book"]);
    expect(loadLocal()?.plan).toEqual([meal]);
    await act(async () => activeTab.actions.setStore("checkers"));
    expect(loadLocal()?.categories).toEqual(["New book"]);
  } finally {
    await act(async () => otherRoot.unmount());
  }
});
test("restoring only personal data from a second tab preserves the newer local Recipe Book", async () => {
  await mount();
  const staleTab = app;
  const otherRoot = root;
  try {
    await mount();
    const activeTab = app;
    await act(async () => app.actions.saveProduct({ ...app.catalog.products.get("artichokes")!, today: 123 }));
    expect(loadLocal()?.productEdits.artichokes?.today).toBe(123);
    await act(async () =>
      staleTab.actions.restorePersonal({ v: 1, settings: { priceBasis: "today" }, lists: {}, plan: [meal], pantry: [] }),
    );
    expect(loadLocal()?.plan).toEqual([meal]);
    expect(loadLocal()?.productEdits.artichokes?.today).toBe(123);
    await act(async () => activeTab.actions.saveProduct({ ...activeTab.catalog.products.get("artichokes")!, today: 125 }));
    expect(loadLocal()?.plan).toEqual([meal]);
  } finally {
    await act(async () => otherRoot.unmount());
  }
});

test("a later shop-only edit from another tab must not undo a personal restore", async () => {
  await mount();
  const original = app,
    other = root;
  try {
    await mount();
    await act(async () => app.actions.restorePersonal({ ...emptyUserData(), plan: [meal] }));
    expect(loadLocal()?.plan).toEqual([meal]);
    await act(async () => original.actions.setStore("checkers"));
    expect(loadLocal()?.settings.store).toBe("checkers");
    expect(app.data.plan).toEqual([meal]);
    expect(loadLocal()?.plan).toEqual([meal]);
  } finally {
    await act(async () => other.unmount());
  }
});

test("a temporary storage failure cannot drop an in-memory meal on the next shop edit", async () => {
  await mount();
  await act(async () => app.actions.addToPlan(meal));
  expect(loadLocal()?.plan).toEqual([meal]);
  const second = { ...meal, id: "new" };
  const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw Error("quota");
  });
  await act(async () => app.actions.addToPlan(second));
  expect(app.data.plan).toEqual([meal, second]);
  expect(loadLocal()?.plan).toEqual([meal]);
  blocked.mockRestore();
  await act(async () => app.actions.setStore("checkers"));
  expect.soft(app.data.plan).toEqual([meal, second]);
  expect(loadLocal()?.plan).toEqual([meal, second]);
});

test("unrelated price edit from a stale tab should retain locally restored categories", async () => {
  await mount();
  const first = root,
    old = app;
  try {
    await mount();
    await act(async () => app.actions.restoreBook({ categories: ["Restored"], recipeEdits: {}, productEdits: {} }));
    expect(loadLocal()?.categories).toEqual(["Restored"]);
    await act(async () => old.actions.saveProduct({ ...old.catalog.products.get("artichokes")!, today: 123 }));
    expect(loadLocal()?.productEdits.artichokes?.today).toBe(123);
    expect(loadLocal()?.categories).toEqual(["Restored"]);
  } finally {
    await act(async () => first.unmount());
  }
});
