import { createClient } from "@supabase/supabase-js";
import { expect, test, vi } from "vitest";
import type { Product } from "../src/types";
import { runPriceCheck } from "./update-prices";

const item: Product = {
  key: "marrows", name: "Marrows", today: 100, regular: 100, packSize: 350,
  unit: "g", note: "", section: "Veg", updated: "2026-12-20",
  link: "https://www.woolworths.co.za/prod/_/A-123",
};
const version = "2026-12-21T05:00:01.123Z";
const read = async () => '<script type="application/ld+json">{"@type":"Product","offers":{"price":"110"}}</script>';

// Exercise the actual PostgREST filters without contacting Supabase or a store.
function mockDatabase(fresh?: Product, conflict = false) {
  const writes: { url: URL; method: string; body: unknown }[] = [];
  let reads = 0;
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method || "GET";
    if (method !== "GET") {
      writes.push({ url, method, body: JSON.parse(String(init?.body)) });
      return Response.json(conflict ? [] : [{ part: "catalog" }]);
    }
    if (!url.pathname.endsWith("/book_parts")) return Response.json([]);
    const productEdits = ++reads === 2 && fresh ? { [fresh.key]: fresh } : {};
    return Response.json([{ body: { productEdits, categories: ["Test"] }, updated_at: version }]);
  };
  const sb = createClient("https://example.invalid", "test", {
    global: { fetch: fakeFetch }, auth: { persistSession: false, autoRefreshToken: false },
  });
  return { sb, writes };
}

test.each(["woolworths", "checkers"] as const)("three refusals stop %s and account for skipped links", async store => {
  const { sb } = mockDatabase();
  const seeded = Array.from({ length: 100 }, (_, i): Product => ({
    ...item, key: String(i),
    link: store === "woolworths" ? item.link : "",
    checkers: store === "checkers" ? {
      ...item, link: "https://www.checkers.co.za/product/example", match: "same", price: 100,
    } : null,
  }));
  const refuse = vi.fn(async () => { throw new Error("HTTP 429"); });
  const result = await runPriceCheck(sb, { seeded, read: refuse, pause: 0 });
  expect(refuse).toHaveBeenCalledTimes(3);
  expect(result.counts[store]).toMatchObject({ attempted: 3, successful: 0, skipped: 97 });
  expect(result.failed).toBe(store === "woolworths");
});

test("a recent R60 baseline puts a fetched R110 price on hold", async () => {
  const { sb, writes } = mockDatabase({ ...item, today: 60, regular: 60 });
  await runPriceCheck(sb, { seeded: [item], read });
  expect(writes).toHaveLength(1);
  expect(writes[0].url.pathname).toMatch(/price_holds$/);
  expect(writes[0].body).toMatchObject({ today: 110, was_today: 60, link: item.link });
});

test("a replaced listing never receives an old page's price", async () => {
  const { sb, writes } = mockDatabase({ ...item, link: item.link + "456" });
  const result = await runPriceCheck(sb, { seeded: [item], read });
  expect(writes).toEqual([]);
  expect(result.summary).toContain("Listings changed");
});

test("the final write checks the catalogue version and reports a conflict", async () => {
  const { sb, writes } = mockDatabase({ ...item, note: "An editor's note" }, true);
  await expect(runPriceCheck(sb, { seeded: [item], read })).rejects.toThrow(/Catalogue changed/);
  expect(writes).toHaveLength(1);
  expect(writes[0].method).toBe("PATCH");
  expect(writes[0].url.searchParams.get("updated_at")).toBe("eq." + version);
  expect(writes[0].body).toMatchObject({
    body: { categories: ["Test"], productEdits: { marrows: { today: 110, note: "An editor's note" } } },
  });
});
