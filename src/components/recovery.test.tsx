// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { test, expect, vi, beforeEach, afterEach } from "vitest";
import { AppDataProvider, useApp } from "../lib/store";
import { emptyUserData, pickPersonal, loadLocal } from "../lib/storage";
import App from "../App";
import { ProfilesProvider } from "./Profiles";
import { ReviewsProvider } from "./Reviews";

const meal = { id: "dinner", date: "2026-12-14", recipeId: "easy-chicken-pie", batches: 1, slot: "dinner" } as const;
let body: ReturnType<typeof pickPersonal>, root: ReturnType<typeof createRoot>, app: ReturnType<typeof useApp>;
let member: string, holdWrite: Promise<void> | undefined;
let exists: boolean, slow: boolean, fail: boolean, claims: Map<string, object>;
function Screen() {
  app = useApp();
  return null;
}
async function mount(loading = false) {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root.render(
      <AppDataProvider>
        <Screen />
        {loading && (
          <ProfilesProvider account={null}>
            <ReviewsProvider account={null}>
              <App />
            </ReviewsProvider>
          </ProfilesProvider>
        )}
      </AppDataProvider>,
    ),
  );
  if (!loading) expect(app.sync.book).not.toBe("connecting");
}
async function reload(newTab = false) {
  await act(async () => root.unmount());
  vi.clearAllTimers();
  if (newTab) sessionStorage.clear();
  slow = fail = false;
  await mount();
}
const wait = async (ms = 900) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
beforeEach(async () => {
  slow = fail = false;
  member = "me";
  holdWrite = undefined;
  exists = true;
  claims = new Map();
  body = pickPersonal(emptyUserData());
  history.replaceState(null, "", "/");
  localStorage.clear();
  sessionStorage.clear();
  const db = {
    doc: (path: string) => ({
      get: async () => ({
        exists: !path.endsWith("/personal") || exists,
        data: () => (path.endsWith("/personal") ? structuredClone(body) : {}),
      }),
      set: async (next: typeof body) => {
        if (!path.endsWith("/personal")) return;
        if (fail) throw Error("temporarily offline");
        if (holdWrite) await holdWrite;
        exists = true;
        body = structuredClone(next);
        if (slow) await new Promise((r) => setTimeout(r, 10000));
      },
      onSnapshot: () => () => {},
      collection: () => ({
        doc: (id: string) => ({ set: async (v: object) => claims.set(id, v), delete: async () => claims.delete(id) }),
        limit: () => ({ get: async () => ({ docs: [...claims].map(([id, v]) => ({ id, data: () => v })) }) }),
      }),
    }),
    collection: () => ({ limit: () => ({ get: async () => ({ docs: [] }), onSnapshot: () => () => {} }) }),
  };
  const user = { id: async () => member, isOwner: async () => false, canEdit: async () => true };
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("claude", { use: async (k: string) => (k === "db" ? db : user) });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  await mount();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});
test("a draft without a verified Member stays private after reload", async () => {
  await act(async () => root.unmount());
  const host = Reflect.get(window, "claude");
  vi.stubGlobal("claude", { use: () => new Promise(() => {}) });
  await mount(true);
  expect(app.sync.book).toBe("connecting");
  expect(document.querySelector("nav.tabs")).toBeNull();
  await act(async () => app.actions.addToPlan(meal));
  expect(loadLocal("connecting")?.plan).toEqual([meal]);
  vi.stubGlobal("claude", host);
  await reload();
  await wait();
  expect(app.data.plan).toEqual([]);
  expect(body.plan).toEqual([]);
});

test("removing a meal while its add awaits acknowledgement survives same-tab reload", async () => {
  slow = true;
  await act(async () => app.actions.addToPlan(meal));
  await wait();
  expect(body.plan).toEqual([meal]);
  await act(async () => app.actions.removePlanEntries([meal.id]));
  expect(loadLocal("claude:me")?.plan).toEqual([]);
  await reload();
  expect(app.data.plan).toEqual([]);
});

test("a browser-only restore after a rejected save survives same-tab reload", async () => {
  fail = true;
  await act(async () => app.actions.addToPlan(meal));
  await wait();
  expect(app.sync.personal).toBe("browser");
  const restored = { ...meal, id: "restored" };
  await act(async () => app.actions.restorePersonal({ ...pickPersonal(emptyUserData()), plan: [restored] }));
  expect(loadLocal("claude:me")?.plan).toEqual([restored]);
  const phone = { ...meal, id: "phone" };
  body.plan = [phone];
  await reload();
  expect(app.data.plan).toEqual([phone, restored]);
  await wait();
  expect(body.plan).toEqual([phone, restored]);
});

test("first save and subsequent edits stop replaying once acknowledged", async () => {
  await act(async () => app.actions.addToPlan(meal));
  exists = false;
  await reload();
  expect(body.plan).toEqual([meal]);
  await act(async () => app.actions.setStore("checkers"));
  await wait();
  expect(body.settings.store).toBe("checkers");
  // A second client now removes the meal and changes shops.
  body = pickPersonal(emptyUserData());
  await reload(true);
  expect(app.data.plan).toEqual([]);
  expect(app.data.settings.store).toBeUndefined();
});

test("another Member cannot replay edits left behind in this browser", async () => {
  await act(async () => app.actions.addToPlan(meal));
  member = "other";
  await reload(true);
  expect(app.data.plan).toEqual([]);
  await wait();
  expect(body.plan).toEqual([]);
  member = "me";
  await reload(true);
  expect(app.data.plan).toEqual([meal]);
});

test("if the browser cannot retain a pending restore, it keeps the previous Plan", async () => {
  fail = true;
  await act(async () => app.actions.addToPlan(meal));
  await wait();
  const write = Storage.prototype.setItem;
  const quota = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
    if (key.startsWith("recipe-hub:pending:")) throw new DOMException("Storage full", "QuotaExceededError");
    write.call(this, key, value);
  });
  try {
    await act(async () => {
      await expect(app.actions.restorePersonal(pickPersonal(emptyUserData()))).rejects.toThrow();
    });
    expect(loadLocal("claude:me")?.plan).toEqual([meal]);
  } finally {
    quota.mockRestore();
  }
  await reload(true);
  expect(app.data.plan).toEqual([meal]);
});

test("an edit during sign-in belongs only to the connecting Member", async () => {
  await act(async () => root.unmount());
  const host = Reflect.get(window, "claude");
  member = "second";
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  vi.stubGlobal("claude", {
    use: async (k: string) => {
      await gate;
      return host.use(k);
    },
  });
  await mount(true);
  expect(app.sync.book).toBe("connecting");
  await act(async () => app.actions.addToPlan(meal));
  await act(async () => release());
  await wait();
  expect(body.plan).toEqual([meal]);
  member = "me";
  body = pickPersonal(emptyUserData());
  await reload(true);
  await wait();
  expect(body.plan).toEqual([]);
});
test("signed-out edits stay out of the prior Member's account", async () => {
  const host = Reflect.get(window, "claude");
  vi.stubGlobal("claude", { use: async () => null });
  await act(async () => root.unmount());
  await mount(true);
  expect(app.sync.book).toBe("signed-out");
  await act(async () => app.actions.addToPlan(meal));
  vi.stubGlobal("claude", host);
  await reload(true);
  await wait();
  expect(body.plan).toEqual([]);
});

test("a new Member without an account row cannot inherit the previous Member's cached Plan", async () => {
  await act(async () => app.actions.addToPlan(meal));
  await wait();
  expect(body.plan).toEqual([meal]);
  member = "new";
  body = pickPersonal(emptyUserData());
  exists = false;
  await reload(true);
  expect(app.data.plan).toEqual([]);
  expect(body.plan).toEqual([]);
});

test("a confirmed personal replacement supersedes an older unsent edit from a closed tab", async () => {
  const first = root,
    replacing = app;
  await mount();
  await act(async () => app.actions.addToPlan(meal));
  expect(loadLocal("claude:me")?.plan).toEqual([meal]);
  await act(async () => root.unmount());
  vi.clearAllTimers();
  root = first;
  const restored = { ...meal, id: "backup" };
  await act(async () => replacing.actions.restorePersonal({ ...pickPersonal(emptyUserData()), plan: [restored] }));
  expect(body.plan).toEqual([restored]);
  await reload(true);
  expect.soft(app.data.plan).toEqual([restored]);
  await wait();
  expect(body.plan).toEqual([restored]);
});

test("a first connection cannot assign an unowned draft to another Member", async () => {
  await act(async () => root.unmount());
  const host = Reflect.get(window, "claude");
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal("claude", { use: () => new Promise(() => {}) });
  await mount(true);
  await act(async () => app.actions.addToPlan(meal));
  expect(loadLocal("connecting")?.plan).toEqual([meal]);
  vi.stubGlobal("claude", host);
  await reload(true);
  await wait();
  expect(app.data.plan).toEqual([]);
  expect(body.plan).toEqual([]);
});

test("a delete survives when the earlier addition reaches the server after remount", async () => {
  let release!: () => void;
  holdWrite = new Promise<void>((r) => (release = r));
  await act(async () => app.actions.addToPlan(meal));
  await wait();
  expect(claims.size).toBe(1);
  expect(body.plan).toEqual([]);
  await act(async () => app.actions.removePlanEntries([meal.id]));
  await reload(true);
  expect(app.data.plan).toEqual([]);
  await act(async () => release());
  await wait(4000);
  await reload(true);
  expect(app.data.plan).toEqual([]);
});

test("reconnecting after a local restore preserves a newer phone extra for the same week", async () => {
  const week = "2026-12-14";
  const old = { id: "old", text: "Tea", price: null },
    newExtra = { id: "phone", text: "Coffee", price: null };
  body.lists[week] = { got: [], extras: [old] };
  await reload();
  fail = true;
  await act(async () => app.actions.setStore("checkers"));
  await wait();
  expect(app.sync.personal).toBe("browser");
  await act(async () => app.actions.restorePersonal(pickPersonal(emptyUserData())));
  body.lists[week].extras.push(newExtra);
  await reload(true);
  await wait();
  expect(body.lists[week]?.extras).toEqual([newExtra]);
});

test("an unreadable pending record cannot block recovery from a different page", async () => {
  await act(async () => app.actions.addToPlan(meal));
  localStorage.setItem("recipe-hub:pending:claude%3Ame:damaged", "{");
  await reload(true);
  expect(app.data.plan).toEqual([meal]);
  await wait();
  expect(body.plan).toEqual([meal]);
});

async function interruptConnection() {
  await act(async () => root.unmount());
  const host = Reflect.get(window, "claude");
  const user = await host.use("user");
  const actual = await user.id();
  vi.stubGlobal("claude", {
    use: async (name: string) =>
      name === "user" ? { ...user, id: async () => actual, canEdit: () => new Promise(() => {}) } : host.use(name),
  });
  await mount(true);
  expect(app.sync.book).toBe("connecting");
  await act(async () => app.actions.addToPlan(meal));
  expect(loadLocal("claude:me")?.plan).toContainEqual(meal);
  vi.stubGlobal("claude", host);
}
test("an interrupted draft created with A signed in must not reach B after reload", async () => {
  await interruptConnection();
  member = "second";
  body = pickPersonal(emptyUserData());
  await reload();
  expect.soft(app.data.plan).toEqual([]);
  await wait();
  expect(body.plan).toEqual([]);
  member = "me";
  await reload(true);
  expect(app.data.plan).toEqual([meal]);
});
test("the original Member recovers a draft after a reload", async () => {
  await interruptConnection();
  await reload();
  expect(app.data.plan).toEqual([meal]);
});

test("navigating to Plan during connection retains the draft on reload", async () => {
  vi.stubGlobal("scrollTo", vi.fn());
  await interruptConnection();
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>("nav.tabs button")].find((tab) => tab.textContent?.startsWith("Week"))!.click());
  expect(location.hash).toBe("#plan");
  await reload();
  expect(app.data.plan).toEqual([meal]);
});

test.each([false, true])("a replacement supersedes an open tab’s older edit (later shop edit %s)", async (editAgain) => {
  const replacing = app,
    first = root;
  try {
    await mount();
    const other = app;
    await act(async () => other.actions.addToPlan(meal));
    const restored = { ...meal, id: "backup" };
    await act(async () => replacing.actions.restorePersonal({ ...pickPersonal(emptyUserData()), plan: [restored] }));
    expect(body.plan).toEqual([restored]);
    if (editAgain) await act(async () => other.actions.setStore("checkers"));
    await wait();
    expect(body.plan).toEqual([restored]);
    if (editAgain) expect(body.settings.store).toBe("checkers");
  } finally {
    await act(async () => first.unmount());
  }
});

test("a guest can resume a browser-only Plan after a Member used the browser", async () => {
  const host = Reflect.get(window, "claude");
  vi.stubGlobal("claude", { use: async () => null });
  await reload(true);
  await act(async () => app.actions.addToPlan(meal));
  expect(loadLocal("guest")?.plan).toEqual([meal]);
  vi.stubGlobal("claude", host);
  await reload(true);
  await wait();
  expect(body.plan).toEqual([]);
  vi.stubGlobal("claude", { use: async () => null });
  await reload(true);
  expect(app.data.plan).toEqual([meal]);
});
test("preserve the unowned browser Plan for safe migration when no remote copy exists", async () => {
  localStorage.clear();
  localStorage.setItem("recipe-hub:v1", JSON.stringify({ ...emptyUserData(), plan: [meal] }));
  exists = false;
  await reload(true);
  await wait();
  expect(body.plan).toEqual([]);
  expect(loadLocal(null)?.plan).toEqual([meal]);
});

test("a signed-out result must preserve the interrupted draft for recovery", async () => {
  await interruptConnection();
  const host = Reflect.get(window, "claude");
  vi.stubGlobal("claude", { use: async () => null });
  await reload();
  expect(app.sync.book).toBe("signed-out");
  expect(app.data.plan).toEqual([]);
  vi.stubGlobal("claude", host);
  await reload();
  expect(app.data.plan).toEqual([meal]);
});

test("deleting a recovered meal before its original upload lands keeps it deleted", async () => {
  let release!: () => void;
  holdWrite = new Promise<void>((r) => (release = r));
  await act(async () => app.actions.addToPlan(meal));
  await wait();
  expect(claims.size).toBe(1);
  await reload(true);
  expect(app.data.plan).toEqual([meal]);
  await act(async () => app.actions.removePlanEntries([meal.id]));
  expect(app.data.plan).toEqual([]);
  await act(async () => release());
  await wait(4000);
  await reload(true);
  expect(app.data.plan).toEqual([]);
});

test("a connecting edit preserves an existing browser-only Plan for the same Member", async () => {
  const previous = { ...meal, id: "previous" };
  localStorage.clear();
  localStorage.setItem("recipe-hub:v1", JSON.stringify({ ...emptyUserData(), cacheOwner: "claude:me", plan: [previous] }));
  exists = false;
  await interruptConnection();
  await act(async () => app.actions.setStore("checkers"));
  await reload();
  expect(app.data.plan.map((entry) => entry.id).sort()).toEqual(["dinner", "previous"]);
});
