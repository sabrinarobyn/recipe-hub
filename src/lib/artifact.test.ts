import { expect, test, vi } from "vitest";
import { connectRemote, emptyUserData, pickPersonal, type Personal } from "./storage";

const meal = { id: "m", date: "2026-12-14", recipeId: "easy-chicken-pie", slot: "dinner", batches: 1 } as const;

test.each([true, false])("a delayed shop edit preserves a completed Plan save (writer collection %s)", async (claims) => {
  let body = pickPersonal(emptyUserData());
  const writers = new Map<string, object>();
  let unblock!: () => void, signal!: () => void;
  const paused = new Promise<void>((resolve) => {
    signal = resolve;
  });
  const resume = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  const doc = {
    get: async () => {
      const value = structuredClone(body);
      return { exists: true, data: () => value };
    },
    set: async (next: Personal) => {
      if (next.settings.store === "checkers") {
        signal();
        await resume;
      }
      body = structuredClone(next);
    },
    collection: claims
      ? () => ({
          doc: (id: string) => ({
            set: async (value: object) => {
              writers.set(id, value);
            },
            delete: async () => {
              writers.delete(id);
            },
          }),
          limit: () => ({ get: async () => ({ docs: [...writers].map(([id, value]) => ({ id, data: () => value })) }) }),
        })
      : undefined,
  };
  const user = { id: async () => "me", isOwner: async () => false, canEdit: async () => true };
  const connect = async () => {
    const db = { doc: () => (claims ? { ...doc } : doc), collection: () => ({}) };
    vi.stubGlobal("window", { claude: { use: async (k: string) => (k === "db" ? db : user) } });
    const connection = await connectRemote();
    if (connection.kind !== "ok") throw Error("Could not connect");
    return connection.store;
  };
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const laptop = await connect(),
      phone = await connect();
    const l = (await laptop.loadPersonal())!,
      p = (await phone.loadPersonal())!;
    const saving = laptop.savePersonal({ ...l, settings: { ...l.settings, store: "checkers" } });
    await paused;
    if (claims) vi.setSystemTime(Date.now() + 31000);
    await phone.savePersonal({ ...p, plan: [meal] });
    expect((await phone.loadPersonal())!.plan).toEqual([meal]);
    unblock();
    await saving;
    expect(await (await connect()).loadPersonal()).toMatchObject({ settings: { store: "checkers" }, plan: [meal] });
  } finally {
    unblock();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

test.each(["shop", "legacy", "versioned", "meal and shop", "meal"])(
  "separate get/set clients retain both changes when the delayed edit is %s",
  async (scenario) => {
    const empty = pickPersonal(emptyUserData());
    const { pantry, ...legacy } = empty;
    const initial = scenario === "legacy" ? legacy : scenario === "versioned" ? { ...empty, revision: 1 } : empty;
    const docs = new Map<string, object>([["data/users/me/personal", initial]]);
    let unblock!: () => void, signal!: () => void;
    const paused = new Promise<void>((resolve) => {
      signal = resolve;
    });
    const resume = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    const user = { id: async () => "me", isOwner: async () => false, canEdit: async () => true };
    async function connect(slow = false) {
      const db = {
        doc: (path: string) => ({
          get: async () => ({ exists: docs.has(path), data: () => docs.get(path) }),
          set: async (next: object) => {
            if (slow) {
              signal();
              await resume;
            }
            docs.set(path, structuredClone(next));
          },
        }),
        collection: () => ({}),
      };
      vi.stubGlobal("window", { claude: { use: async (key: string) => (key === "db" ? db : user) } });
      const connection = await connectRemote();
      if (connection.kind !== "ok") throw Error("Could not connect");
      return connection.store;
    }
    try {
      const laptop = await connect(true),
        phone = await connect();
      const l = (await laptop.loadPersonal())!,
        p = (await phone.loadPersonal())!;
      const settings = scenario === "meal" ? l.settings : { ...l.settings, store: "checkers" as const };
      const plan = scenario.startsWith("meal") ? [{ ...meal, id: "laptop" }] : [];
      const saving = laptop.savePersonal({ ...l, settings, plan });
      await paused;
      await phone.savePersonal({ ...p, plan: [meal] });
      unblock();
      await saving;
      const fresh = await connect();
      expect(await fresh.loadPersonal()).toMatchObject({ settings, plan: [meal, ...plan] });
      await fresh.savePersonal(pickPersonal(emptyUserData()), "replace");
      expect(await (await connect()).loadPersonal()).toEqual(pickPersonal(emptyUserData()));
    } finally {
      unblock();
      vi.unstubAllGlobals();
    }
  },
);

test("a refused restore after a writer expires never becomes visible on reload", async () => {
  const initial = { ...pickPersonal(emptyUserData()), plan: [meal] };
  const writers = new Map<string, object>([["old", { expires: Date.now() - 1, revision: 1 }]]);
  const db = {
    doc: () => ({
      get: async () => ({ exists: true, data: () => initial }),
      set: async () => {
        throw Error("write refused");
      },
      collection: () => ({
        doc: (id: string) => ({
          set: async (v: object) => writers.set(id, v),
          delete: async () => writers.delete(id),
        }),
        limit: () => ({ get: async () => ({ docs: Array.from(writers, ([id, value]) => ({ id, data: () => value })) }) }),
      }),
    }),
    collection: () => ({}),
  };
  const user = { id: async () => "me", isOwner: async () => false, canEdit: async () => true };
  vi.stubGlobal("window", { claude: { use: async (key: string) => (key === "db" ? db : user) } });
  try {
    const connect = async () => {
      const c = await connectRemote();
      if (c.kind !== "ok") throw Error("Could not connect");
      return c.store;
    };
    const client = await connect();
    await client.loadPersonal();
    await expect(client.savePersonal(pickPersonal(emptyUserData()), "replace")).rejects.toThrow("write refused");
    expect(await (await connect()).loadPersonal()).toEqual(initial);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("a delayed checkpoint cannot hide a racing save", async () => {
  const primary = "data/users/me/personal";
  const docs = new Map<string, object>([[primary, pickPersonal(emptyUserData())]]);
  const meal = { id: "phone", recipeId: "easy-chicken-pie", batches: 1, slot: "dinner", date: "2026-12-14" } as const;
  let enter!: () => void, release!: () => void, start!: () => void;
  const checkpoint = new Promise<void>((r) => (enter = r)),
    pause = new Promise<void>((r) => (release = r)),
    ready = new Promise<void>((r) => (start = r));
  async function connect(laptop = false) {
    const db = {
      doc: (path: string) => ({
        get: async () => ({ exists: docs.has(path), data: () => structuredClone(docs.get(path)) }),
        set: async (value: object) => {
          if (laptop && path.endsWith("/confirmed")) {
            enter();
            await pause;
          }
          if (!laptop && path === primary) {
            start();
            await checkpoint;
          }
          docs.set(path, structuredClone(value));
        },
      }),
      collection: () => ({}),
    };
    vi.stubGlobal("window", {
      claude: {
        use: async (name: string) =>
          name === "db" ? db : { id: async () => "me", canEdit: async () => true, isOwner: async () => false },
      },
    });
    const result = await connectRemote();
    if (result.kind !== "ok") throw Error("offline");
    return result.store;
  }
  try {
    const phone = await connect(),
      laptop = await connect(true);
    const p = (await phone.loadPersonal())!,
      l = (await laptop.loadPersonal())!;
    const a = phone.savePersonal({ ...p, plan: [meal] });
    await ready;
    const b = laptop.savePersonal({ ...l, plan: [{ ...meal, id: "laptop" }] });
    await a;
    release();
    await b;
    const fresh = await (await connect()).loadPersonal();
    expect(fresh?.plan.map((x) => x.id).sort()).toEqual(["laptop", "phone"]);
  } finally {
    release();
    vi.unstubAllGlobals();
  }
});
