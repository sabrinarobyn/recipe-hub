import { createClient } from "@supabase/supabase-js";
import { connectSupabase } from "./supabase";
import { buildShoppingList } from "./costing";
import { buildCatalog } from "./store";
import { buildPantry, cookMeal, correctPantry, pantryAmount, tickGot, uncookMeal, untickGot, weekNetting } from "./kitchen";
import { mergePersonal, personalStore } from "./personal";
import { expect, test, vi } from "vitest";
import { connectRemote, emptyUserData, pickPersonal, type Personal } from "./storage";
import seed from "../data/seed.json";

const meal = { id: "dinner", date: "2026-12-14", slot: "dinner", recipeId: seed.recipes[0].id, batches: 1 } as const;

test("a stale laptop changing shops keeps the phone's saved meal", async () => {
  let body = pickPersonal(emptyUserData());
  const doc = {
    get: async () => ({ exists: true, data: () => structuredClone(body) }),
    set: async (next: Personal) => { body = structuredClone(next); },
  };
  const db = { doc: () => doc, collection: () => ({}) };
  const user = { id: async () => "member", isOwner: async () => false, canEdit: async () => true };
  vi.stubGlobal("window", { claude: { use: async (key: string) => key === "db" ? db : user } });
  try {
    const phone = await connectRemote();
    const laptop = await connectRemote();
    if (phone.kind !== "ok" || laptop.kind !== "ok") throw new Error("Could not connect");
    const p = (await phone.store.loadPersonal())!;
    const l = (await laptop.store.loadPersonal())!;
    await phone.store.savePersonal({ ...p, plan: [meal] });
    await laptop.store.savePersonal({ ...l, settings: { ...l.settings, store: "checkers" } });
    expect(await phone.store.loadPersonal()).toMatchObject({ plan: [meal], settings: { store: "checkers" } });
  } finally {
    vi.unstubAllGlobals();
  }
});

test("two Supabase clients racing to save keep both meals and a later settings edit", async () => {
  let row = { body: pickPersonal(emptyUserData()), updated_at: "2026-12-14T12:00:00Z" };
  // In-memory PostgREST endpoint. Both readers can observe the same version.
  const client = () => createClient("http://localhost:54321", "test", {
    auth: { persistSession: false },
    global: {
      fetch: async (url, options) => {
        const params = new URL(String(url)).searchParams;
        if (options?.method === "GET") return Response.json([row]);
        const expected = params.get("updated_at");
        if (expected && expected !== "eq." + row.updated_at) return Response.json([]);
        row = JSON.parse(String(options?.body));
        return Response.json([row]);
      },
    },
  });
  const member = { userId: "member", role: "viewer", email: "member@example.test" } as const;
  const phone = await connectSupabase(member, client());
  const laptop = await connectSupabase(member, client());
  const p = (await phone.loadPersonal())!;
  const l = (await laptop.loadPersonal())!;
  const lunch = { ...meal, id: "lunch", slot: "lunch" } as const;
  await Promise.all([phone.savePersonal({ ...p, plan: [meal] }), laptop.savePersonal({ ...l, plan: [lunch] })]);
  await laptop.savePersonal({ ...l, plan: [lunch], settings: { priceBasis: "regular" } });
  const saved = (await phone.loadPersonal())!;
  expect(saved.plan).toEqual(expect.arrayContaining([meal, lunch]));
  expect(saved.settings.priceBasis).toBe("regular");
});

test("switching shops while connecting neither resurrects cached meals nor drops new ones", () => {
  const base = pickPersonal(emptyUserData());
  const cached = { ...base, plan: [{ ...meal, id: "old" }] };
  const local = { ...cached, settings: { ...cached.settings, store: "checkers" as const } };
  const account = { ...base, plan: [meal], settings: { priceBasis: "regular" as const } };
  expect(mergePersonal(cached, local, account)).toEqual({ ...account, settings: { priceBasis: "regular", store: "checkers" } });
});

test("a rescaled Cooked meal stays before the later correction on reload", async () => {
  const dinner = { ...meal, recipeId: "5-veg-mince-freezer-base" };
  const catalog = buildCatalog(emptyUserData());
  const pantry = correctPantry(cookMeal([], dinner, catalog, meal.date), "baby_marrows", 400, meal.date);
  const client = account({ ...pickPersonal(emptyUserData()), plan: [dinner], pantry })();
  const data = (await client.loadPersonal())!;
  const twice = { ...dinner, batches: 2 };
  const resized = cookMeal(data.pantry, twice, catalog, "2026-12-16");
  expect(pantryAmount(buildPantry(resized), "baby_marrows")).toBe(400);
  await client.savePersonal({ ...data, plan: [twice], pantry: resized });
  const saved = (await client.loadPersonal())!;
  expect(saved.pantry.at(-1)?.kind).toBe("correction");
  expect(saved.pantry[0]).toMatchObject({ kind: "cooked", at: meal.date });
  expect(pantryAmount(buildPantry(saved.pantry), "baby_marrows")).toBe(400);
});

function account(initial: Personal) {
  let body = initial;
  let version = 0;
  return () => personalStore(
    async () => ({ body: structuredClone(body), version: String(version) }),
    async (next, expected) => {
      if (String(version) !== expected) return false;
      body = structuredClone(next);
      version++;
      return true;
    },
  );
}

test.each([true, false])("removing a concurrently cooked meal removes its deductions (cook first: %s)", async (cookFirst) => {
  const client = account({ ...pickPersonal(emptyUserData()), plan: [meal] });
  const phone = client();
  const laptop = client();
  const p = (await phone.loadPersonal())!;
  const l = (await laptop.loadPersonal())!;
  const cook = () => phone.savePersonal({ ...p, pantry: cookMeal(p.pantry, meal, buildCatalog(emptyUserData()), meal.date) });
  const remove = () => laptop.savePersonal({ ...l, plan: [] });
  for (const save of cookFirst ? [cook, remove] : [remove, cook]) await save();
  expect(await phone.loadPersonal()).toMatchObject({ plan: [], pantry: [] });
});

test("overlapping artifact saves retain both the meal and the shop", async () => {
  let body = pickPersonal(emptyUserData());
  const writers = new Map<string, object>();
  const db = {
    doc: () => ({
      get: async () => {
        const snapshot = structuredClone(body);
        return { exists: true, data: () => snapshot };
      },
      set: async (next: Personal) => { body = structuredClone(next); },
      collection: () => ({
        doc: (id: string) => ({
          set: async (value: object) => { writers.set(id, value); },
          delete: async () => { writers.delete(id); },
        }),
        limit: () => ({ get: async () => ({ docs: [...writers].map(([id, value]) => ({ id, data: () => value })) }) }),
      }),
    }),
    collection: () => ({}),
  };
  const user = { id: async () => "member", isOwner: async () => false, canEdit: async () => true };
  vi.stubGlobal("window", { claude: { use: async (key: string) => key === "db" ? db : user } });
  try {
    const phone = await connectRemote();
    const laptop = await connectRemote();
    if (phone.kind !== "ok" || laptop.kind !== "ok") throw new Error("Could not connect");
    const p = (await phone.store.loadPersonal())!;
    const l = (await laptop.store.loadPersonal())!;
    await Promise.all([
      phone.store.savePersonal({ ...p, plan: [meal] }),
      laptop.store.savePersonal({ ...l, settings: { ...l.settings, store: "checkers" } }),
    ]);
    expect(await phone.store.loadPersonal()).toMatchObject({ plan: [meal], settings: { store: "checkers" } });
    expect(writers.size).toBe(0);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("an explicit replacement stops if another device writes during restore", async () => {
  const saved = { ...pickPersonal(emptyUserData()), plan: [meal] };
  let version = 1;
  const client = personalStore(
    async () => ({ body: saved, version: String(version) }),
    async (_, expected) => {
      version++;
      return expected === String(version);
    },
  );
  await client.loadPersonal();
  await expect(client.savePersonal(pickPersonal(emptyUserData()), "replace")).rejects.toThrow("changed during restore");
  expect(version).toBe(2);
});

test.each([true, false])("Cooked and a concurrent scale change use the saved batches (cook first: %s)", async (cookFirst) => {
  const dinner = { ...meal, recipeId: "5-veg-mince-freezer-base" };
  const pantry = correctPantry([], "baby_marrows", 700, meal.date);
  const client = account({ ...pickPersonal(emptyUserData()), plan: [dinner], pantry });
  const phone = client(), laptop = client();
  const p = (await phone.loadPersonal())!, l = (await laptop.loadPersonal())!;
  const cook = () => phone.savePersonal({ ...p, pantry: cookMeal(p.pantry, dinner, buildCatalog(emptyUserData()), meal.date) });
  const scale = () => laptop.savePersonal({ ...l, plan: [{ ...dinner, batches: 2 }] });
  for (const save of cookFirst ? [cook, scale] : [scale, cook]) await save();
  const saved = (await client().loadPersonal())!;
  expect(saved.plan[0].batches).toBe(2);
  expect(buildPantry(saved.pantry).get("baby_marrows")?.amount).toBe(70);
});

test("moving a Planned Meal does not undo the other device's batch change and deductions", () => {
  const dinner = { id: "m", date: "2026-12-14", slot: "dinner", recipeId: "5-veg-mince-freezer-base", batches: 1 } as const;
  const cat = buildCatalog(emptyUserData());
  const stock = correctPantry([], "baby_marrows", 700, dinner.date);
  const base = { ...pickPersonal(emptyUserData()), plan: [dinner], pantry: cookMeal(stock, dinner, cat, dinner.date) };
  const twice = { ...dinner, batches: 2 };
  const phone = { ...base, plan: [twice], pantry: cookMeal(base.pantry, twice, cat, dinner.date) };
  expect(pantryAmount(buildPantry(phone.pantry), "baby_marrows")).toBe(70);
  const laptop = { ...base, plan: [{ ...dinner, date: "2026-12-15" }] };
  for (const result of [mergePersonal(base, laptop, phone), mergePersonal(base, phone, laptop)]) {
    expect.soft(result.plan[0]).toMatchObject({ date: "2026-12-15", batches: 2 });
    expect.soft(pantryAmount(buildPantry(result.pantry), "baby_marrows")).toBe(70);
  }
});

test.each([false, true])("duplicate top-ups preserve later Corrections (corrected %s)", (corrected) => {
  const week = "2026-12-14",
    key = "baby_marrows";
  const dinner = { id: "m", date: week, slot: "dinner", recipeId: "5-veg-mince-freezer-base", batches: 1 } as const;
  const cat = buildCatalog(emptyUserData());
  const got = tickGot([], week, buildShoppingList([dinner], cat), key, week);
  const pantry = cookMeal(got, dinner, cat, week);
  expect(pantryAmount(buildPantry(pantry), key)).toBe(35);
  const list = { got: [key], extras: [] };
  const base = { ...pickPersonal(emptyUserData()), plan: [dinner, { ...dinner, id: "new" }], pantry, lists: { [week]: list } };
  const shopping = buildShoppingList(base.plan, cat, weekNetting(pantry, week, list));
  expect(shopping.items.find((i) => i.product.key === key)?.needsNewTick).toBe(true);
  const tick = () => ({ ...base, pantry: tickGot(base.pantry, week, shopping, key, week) });
  const phone = tick();
  if (corrected) phone.pantry = correctPantry(phone.pantry, key, 100, week);
  const result = mergePersonal(base, tick(), phone);
  expect(result.lists[week].got).toEqual([key]);
  expect.soft(pantryAmount(buildPantry(result.pantry), key)).toBe(corrected ? 100 : 385);
  expect.soft(pantryAmount(buildPantry(untickGot(result.pantry, week, key)), key)).toBe(corrected ? 100 : 35);
});

test.each([true, false])("resizing preserves a concurrent stocktake (resize first: %s)", async (resizeFirst) => {
  const dinner = { ...meal, recipeId: "5-veg-mince-freezer-base" };
  const catalog = buildCatalog(emptyUserData());
  const pantry = cookMeal([], dinner, catalog, meal.date);
  const client = account({ ...pickPersonal(emptyUserData()), plan: [dinner], pantry });
  const phone = client(), laptop = client();
  const p = (await phone.loadPersonal())!, l = (await laptop.loadPersonal())!;
  const twice = { ...dinner, batches: 2 };
  const resize = () => phone.savePersonal({ ...p, plan: [twice], pantry: cookMeal(p.pantry, twice, catalog, "2026-12-16") });
  const correct = () => laptop.savePersonal({ ...l, pantry: correctPantry(l.pantry, "baby_marrows", 500, "2026-12-15") });
  for (const save of resizeFirst ? [resize, correct] : [correct, resize]) await save();
  const result = (await client().loadPersonal())!;
  expect(result.pantry).toContainEqual(expect.objectContaining({ kind: "cooked", at: meal.date, productKey: "baby_marrows", amount: 630 }));
  expect(pantryAmount(buildPantry(result.pantry), "baby_marrows")).toBe(500);
});

test("explicitly undoing and cooking again uses the new date after the correction", () => {
  const dinner = { ...meal, recipeId: "5-veg-mince-freezer-base" };
  const catalog = buildCatalog(emptyUserData());
  const pantry = correctPantry(cookMeal([], dinner, catalog, meal.date), "baby_marrows", 500, "2026-12-15");
  const base = { ...pickPersonal(emptyUserData()), plan: [dinner], pantry };
  const fresh = cookMeal(uncookMeal(pantry, dinner.id), dinner, catalog, "2026-12-16");
  const saved = mergePersonal(base, { ...base, pantry: fresh }, base);
  expect(saved.pantry).toEqual(fresh);
  expect(pantryAmount(buildPantry(saved.pantry), "baby_marrows")).toBe(185);
});
