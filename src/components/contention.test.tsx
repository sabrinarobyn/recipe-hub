// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { AppDataProvider, useApp } from "../lib/store";
import { emptyUserData, loadLocal, pickPersonal, type Personal } from "../lib/storage";

test.each([
  { reloadAfter: 1000, cleared: false },
  { reloadAfter: 5000, cleared: false },
  { reloadAfter: 1000, cleared: true },
])("recover unsent Plan changes after $reloadAfter ms unless storage was cleared ($cleared)", async ({ reloadAfter, cleared }) => {
  const meal = { id: "new", date: "2026-12-14", slot: "dinner", recipeId: "easy-chicken-pie", batches: 1 } as const;
  let body = pickPersonal(emptyUserData());
  const writers = new Map<string, object>();
  const db = {
    doc: (path: string) => ({
      get: async () => ({ exists: true, data: () => (path.endsWith("/personal") ? structuredClone(body) : {}) }),
      set: async (next: Personal) => {
        if (path.endsWith("/personal")) body = structuredClone(next);
      },
      onSnapshot: () => () => {},
      collection: () => ({
        doc: (id: string) => ({ set: async (value: object) => writers.set(id, value), delete: async () => writers.delete(id) }),
        limit: () => ({ get: async () => ({ docs: [...writers].map(([id, value]) => ({ id, data: () => value })) }) }),
      }),
    }),
    collection: () => ({ limit: () => ({ get: async () => ({ docs: [] }), onSnapshot: () => () => {} }) }),
  };
  const user = { id: async () => "me", isOwner: async () => false, canEdit: async () => true };
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("claude", { use: async (key: string) => (key === "db" ? db : user) });
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  localStorage.clear();
  sessionStorage.clear();
  let root!: Root, app!: ReturnType<typeof useApp>;
  function Screen() {
    app = useApp();
    return null;
  }
  async function mount() {
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () =>
      root.render(
        <AppDataProvider>
          <Screen />
        </AppDataProvider>,
      ),
    );
  }
  try {
    await mount();
    expect(app.sync.personal).toBe("account");
    writers.set("another", { expires: Date.now() + 30000 });
    setTimeout(() => writers.delete("another"), 2500);
    await act(async () => app.actions.addToPlan(meal));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(reloadAfter);
    });
    expect(loadLocal("claude:me")?.plan).toHaveLength(1);
    // Closing the old page cancels timers, including any waiting save.
    vi.clearAllTimers();
    writers.clear();
    body = { ...body, settings: { ...body.settings, store: "checkers" } };
    await act(async () => root.unmount());
    sessionStorage.clear(); // Open a fresh tab without the previous session.
    if (cleared) localStorage.clear();
    await mount();
    expect(app.data.plan).toEqual(cleared ? [] : [meal]);
    expect(app.data.settings.store).toBe("checkers");
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(body.plan).toEqual(cleared ? [] : [meal]);
    expect(body.settings.store).toBe("checkers");
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  }
});
