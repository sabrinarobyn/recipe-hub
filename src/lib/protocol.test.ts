import { test, expect, vi, afterEach } from "vitest";
import { connectRemote, emptyUserData, pickPersonal } from "./storage";
const meal = { id: "phone", date: "2026-12-14", recipeId: "easy-chicken-pie", slot: "dinner", batches: 1 } as const;
const empty = pickPersonal(emptyUserData());
const primary = "data/users/me/personal";
const user = { id: async () => "me", isOwner: async () => false, canEdit: async () => true };
afterEach(() => {
  vi.unstubAllGlobals();
});
function pauseWrite() {
  let signal!: () => void, release!: () => void;
  const paused = new Promise<void>((resolve) => (signal = resolve));
  const resumed = new Promise<void>((resolve) => (release = resolve));
  return {
    paused,
    release,
    hold() {
      signal();
      return resumed;
    },
  };
}

async function connect(
  docs: Map<string, object>,
  options: { before?: (path: string) => Promise<void>; writers?: Map<string, object> } = {},
) {
  const w = options.writers;
  const db = {
    doc: (path: string) => ({
      get: async () => ({ exists: docs.has(path), data: () => structuredClone(docs.get(path)) }),
      set: async (next: object) => {
        await options.before?.(path);
        docs.set(path, structuredClone(next));
      },
      collection: w
        ? () => ({
            doc: (id: string) => ({ set: async (o: object) => w.set(id, o), delete: async () => w.delete(id) }),
            limit: () => ({ get: async () => ({ docs: [...w].map(([id, data]) => ({ id, data: () => data })) }) }),
          })
        : undefined,
    }),
    collection: () => ({}),
  };
  vi.stubGlobal("window", { claude: { use: async (key: string) => (key === "db" ? db : user) } });
  const c = await connectRemote();
  if (c.kind !== "ok") throw Error("offline");
  return c.store;
}

test("a get/set laptop and a phone with a writer collection preserve both meals", async () => {
  const docs = new Map<string, object>([[primary, empty]]);
  const writers = new Map<string, object>();
  const { paused, hold, release } = pauseWrite();
  const laptop = await connect(docs, {
      before: hold,
    }),
    phone = await connect(docs, { writers });
  const l = (await laptop.loadPersonal())!,
    p = (await phone.loadPersonal())!;
  const saving = laptop.savePersonal({ ...l, settings: { ...l.settings, store: "checkers" }, plan: [{ ...meal, id: "laptop" }] });
  await paused;
  await phone.savePersonal({ ...p, plan: [meal] });
  expect((await phone.loadPersonal())?.plan).toEqual([meal]);
  release();
  await saving;
  for (const options of [{}, { writers }]) {
    const fresh = await (await connect(docs, options)).loadPersonal();
    expect.soft(fresh?.plan.map((item) => item.id).sort()).toEqual(["laptop", "phone"]);
  }
});

test("the writer-enabled client sees the other client's preferred shop", async () => {
  const docs = new Map<string, object>([[primary, empty]]);
  const laptop = await connect(docs);
  const local = (await laptop.loadPersonal())!;
  await laptop.savePersonal({ ...local, settings: { ...local.settings, store: "checkers" } });
  const phone = await connect(docs, { writers: new Map() });
  expect((await phone.loadPersonal())?.settings.store).toBe("checkers");
});

test.each([
  [1, false],
  [2, false],
  [3, false],
  [3, true],
] as const)("a delayed replacement preserves a phone meal (confirmation %i, failed phone checkpoint %s)", async (offset, fail) => {
  let count = 0;
  const docs = new Map<string, object>([[primary, empty]]);
  const phoneWrite = pauseWrite();
  const confirmation = pauseWrite();
  try {
    const phone = await connect(docs, {
      before: async (path) => {
        if (path === primary) {
          await phoneWrite.hold();
        }
        if (fail && path.endsWith("/confirmed")) throw Error("checkpoint unreachable");
      },
    });
    const laptop = await connect(docs, {
      before: async (path) => {
        if ((path.endsWith("/confirmed") || path.endsWith("/receipt")) && ++count === offset) {
          await confirmation.hold();
        }
      },
    });
    const p = (await phone.loadPersonal())!,
      l = (await laptop.loadPersonal())!;
    const a = phone.savePersonal({ ...p, plan: [meal] });
    await phoneWrite.paused;
    const b = laptop.savePersonal({ ...l, plan: [] }, "replace");
    await confirmation.paused;
    phoneWrite.release();
    await a;
    expect((await phone.loadPersonal())?.plan).toEqual([meal]);
    confirmation.release();
    const outcome = await Promise.allSettled([b]);
    expect.soft(outcome[0].status).toBe("rejected");
    const fresh = await (await connect(docs)).loadPersonal();
    expect(fresh?.plan.map((x) => x.id).sort()).toEqual(["phone"]);
  } finally {
    phoneWrite.release();
    confirmation.release();
  }
});

test.each(["confirmed", "saved copy"])("a rejected restore must not empty the Plan when only the %s fails", async (kind) => {
  const docs = new Map<string, object>([[primary, { ...empty, plan: [meal] }]]);
  const writers =
    kind === "saved copy" ? new Map<string, object>([["expired", { expires: Date.now() - 100, revision: 1 }]]) : undefined;
  if (writers) {
    const save = writers.set.bind(writers);
    writers.set = (k, v) => {
      if (k.startsWith("saved-")) throw Error("checkpoint unavailable");
      return save(k, v);
    };
  }
  const client = await connect(docs, {
    writers,
    before: async (path) => {
      if (path.endsWith("/confirmed")) throw Error("checkpoint unavailable");
    },
  });
  expect((await client.loadPersonal())?.plan).toEqual([meal]);
  const [result] = await Promise.allSettled([client.savePersonal(empty, "replace")]);
  const fresh = await (await connect(docs, { writers })).loadPersonal();
  expect(fresh?.plan).toEqual(result.status === "rejected" ? [meal] : []);
});

test("changing shop preserves another client's change of price basis", async () => {
  const docs = new Map<string, object>([[primary, empty]]);
  const { paused, hold, release } = pauseWrite();
  const laptop = await connect(docs, {
      before: hold,
    }),
    phone = await connect(docs);
  const l = (await laptop.loadPersonal())!,
    p = (await phone.loadPersonal())!;
  const first = laptop.savePersonal({ ...l, settings: { ...l.settings, store: "checkers" } });
  await paused;
  await phone.savePersonal({ ...p, settings: { ...p.settings, priceBasis: "regular" } });
  expect((await phone.loadPersonal())!.settings.priceBasis).toBe("regular");
  release();
  await first;
  expect((await (await connect(docs)).loadPersonal())!.settings).toMatchObject({ store: "checkers", priceBasis: "regular" });
});

test("a shop edit in flight cannot roll back a completed restore", async () => {
  const docs = new Map<string, object>([[primary, { ...empty, plan: [meal] }]]);
  const { paused, hold, release } = pauseWrite();
  const laptop = await connect(docs, {
    before: hold,
  });
  const phone = await connect(docs);
  const local = (await laptop.loadPersonal())!;
  const edit = laptop.savePersonal({ ...local, settings: { ...local.settings, store: "checkers" } });
  await paused;
  const restored = { ...meal, id: "restored" };
  await phone.savePersonal({ ...empty, plan: [restored] }, "replace");
  expect((await phone.loadPersonal())?.plan).toEqual([restored]);
  release();
  await edit;
  expect(await (await connect(docs)).loadPersonal()).toMatchObject({ plan: [restored], settings: { store: "checkers" } });
});

test.each([
  [false, false],
  [false, true],
  [true, false],
  [true, true],
])("a delayed shop edit preserves the acknowledged phone save (checkpoint failure %s, collection %s)", async (fail, collection) => {
  const docs = new Map<string, object>([[primary, empty]]);
  const writers = new Map<string, object>();
  const { paused, hold, release } = pauseWrite();
  const laptop = await connect(docs, {
      before: hold,
    }),
    phone = await connect(docs, {
      writers: collection ? writers : undefined,
      before: async (path) => {
        if (fail && path.endsWith("/confirmed")) throw Error("checkpoint unreachable");
      },
    });
  const l = (await laptop.loadPersonal())!,
    p = (await phone.loadPersonal())!;
  const saving = laptop.savePersonal({ ...l, settings: { ...l.settings, store: "checkers" } });
  await paused;
  await phone.savePersonal({ ...p, plan: [meal] });
  expect((await phone.loadPersonal())?.plan).toEqual([meal]);
  release();
  await saving;
  for (const options of [{}, { writers }]) {
    const fresh = await (await connect(docs, options)).loadPersonal();
    expect.soft(fresh?.plan.map((item) => item.id).sort()).toEqual(["phone"]);
  }
});

test("a previously started addition cannot return after a newer deletion has completed", async () => {
  const docs = new Map<string, object>([[primary, empty]]);
  const { paused, hold, release } = pauseWrite();
  const original = await connect(docs, {
    before: async (path) => {
      if (path === primary) {
        await hold();
      }
    },
  });
  await original.loadPersonal();
  const adding = original.savePersonal({ ...empty, plan: [meal] });
  await paused;
  const reopened = await connect(docs);
  await reopened.loadPersonal();
  await reopened.savePersonal(empty, "merge", [meal.id]);
  release();
  await adding;
  const fresh = await (await connect(docs)).loadPersonal();
  expect(fresh?.plan).toEqual([]);
});

test("a restore rejected after a concurrent shop change cannot silently empty the previous Plan", async () => {
  const docs = new Map<string, object>([[primary, { ...empty, plan: [meal] }]]);
  const { paused, hold, release } = pauseWrite();
  const restoring = await connect(docs, {
    before: async (path) => {
      if (path.endsWith("/confirmed")) {
        await hold();
      }
    },
  });
  const saving = restoring.savePersonal(empty, "replace");
  await paused;
  const phone = await connect(docs);
  const p = (await phone.loadPersonal())!;
  await phone.savePersonal({ ...p, settings: { ...p.settings, store: "checkers" } });
  release();
  const [result] = await Promise.allSettled([saving]);
  const fresh = await (await connect(docs)).loadPersonal();
  expect(fresh?.settings.store).toBe("checkers");
  expect(fresh?.plan).toEqual(result.status === "rejected" ? [meal] : []);
});
