// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { bookChanges } from "./bookChanges";
import { connectSupabase, type Account } from "./supabase";
import { type Book } from "./storage";
import type { Product } from "../types";

const alice: Account = { userId: "a", email: "a@example.test", role: "editor" };
const spice: Product = { key: "spice", name: "Spice", today: 20, regular: 20, packSize: 20, unit: "g", note: "", section: "", link: "", updated: "2026-11-23" };
const blank: Book = { productEdits: {}, recipeEdits: {}, categories: [] };

beforeEach(() => localStorage.clear());

it("acknowledges only the matching journal entry for the current member", () => {
  const journal = bookChanges();
  journal.connect("supabase:a", blank);
  journal.remember(blank, { ...blank, categories: ["Lunch"] });
  const ack = journal.sending();
  journal.remember(blank, { ...blank, categories: ["Dinner"] });
  ack();
  expect(bookChanges().connect("supabase:b", blank)).toEqual(blank);
  expect(bookChanges().connect("supabase:a", { ...blank, categories: ["Soup"] }).categories).toEqual(["Soup", "Dinner"]);
});

function database() {
  let version = "2026-11-23T12:00:00.000Z";
  let body = { productEdits: {}, categories: [] };
  const update = vi.fn((values: { body: typeof body; updated_at: string }) => {
    const query = {
      eq: (field: string, value: string) => {
        if (field === "updated_at") expected = value;
        return query;
      },
      select: async () => {
        if (expected !== version) return { data: [] };
        version = values.updated_at;
        body = values.body;
        return { data: [{ part: "catalog" }] };
      },
    };
    let expected = "";
    return query;
  });
  const client = {
    from: (table: string) => ({
      update,
      select: () => table === "book_parts"
        ? { eq: () => ({ maybeSingle: async () => ({ data: { body, updated_at: version } }) }) }
        : { data: table === "products" ? [{ key: "spice", body: spice }] : [] },
    }),
  } as unknown as SupabaseClient;
  return { client, update };
}

it("persists absent added products through an interrupted restore and a fresh connection", async () => {
  const { client } = database();
  const store = await connectSupabase(alice, client);
  const before = (await store.loadBook())!;
  expect(before.productEdits.spice).toEqual(spice);
  const oldPage = bookChanges();
  oldPage.connect(store.memberKey, before);
  oldPage.remember(before, store.prepareReplacement!(blank));
  const recovered = bookChanges().connect(store.memberKey, before);
  await store.saveBook(recovered, before);
  const next = await connectSupabase(alice, client);
  expect((await next.loadBook())?.productEdits.spice).toBeNull();
});

it("rejects a stale catalogue write instead of overwriting a newer price", async () => {
  const { client } = database();
  const a = await connectSupabase(alice, client);
  const b = await connectSupabase(alice, client);
  const original = (await a.loadBook())!;
  await b.loadBook();
  const price = (today: number) => ({ ...original, productEdits: { spice: { ...spice, today } } });
  await a.saveBook(price(31), original);
  await expect(b.saveBook(price(26), original)).rejects.toThrow(/catalogue changed/);
  expect((await b.loadBook())?.productEdits.spice?.today).toBe(31);
});

it("never passes unconfirmed writes through another editor’s realtime event", async () => {
  const { seed } = await import("./store");
  let reject!: (reason: Error) => void;
  const inFlight = new Promise<never>((_, fail) => { reject = fail; });
  const upsert = vi.fn().mockReturnValueOnce(inFlight).mockResolvedValue({ error: null });
  const callbacks: Record<string, (payload: unknown) => void> = {};
  const client = {
    from: () => ({ upsert }),
    channel: () => ({
      on(_: string, filter: { table: string }, callback: (payload: unknown) => void) {
        callbacks[filter.table] = callback;
        return this;
      },
      subscribe() { return this; },
    }),
  } as unknown as SupabaseClient;
  const store = await connectSupabase(alice, client);
  let confirmed = blank;
  store.onBook(b => { confirmed = b; });
  const local = { ...blank, recipeEdits: { local: { ...seed.recipes[0], id: "local" } } };
  const write = store.saveBook(local, blank);
  await vi.waitFor(() => expect(upsert).toHaveBeenCalledTimes(1));
  callbacks.recipes({ eventType: "INSERT", new: { id: "other", body: { ...seed.recipes[1], id: "other" } } });
  expect(confirmed.recipeEdits).not.toHaveProperty("local");
  reject(new Error("try later"));
  await expect(write).rejects.toThrow("try later");
  await store.saveBook({ ...confirmed, recipeEdits: { ...confirmed.recipeEdits, ...local.recipeEdits } }, confirmed);
  expect(upsert).toHaveBeenCalledTimes(2);
  expect(upsert.mock.calls[1][0]).toMatchObject([{ id: "local" }]);
});
