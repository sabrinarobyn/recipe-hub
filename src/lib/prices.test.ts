import { describe, expect, it } from "vitest";
import seedJson from "../data/seed.json";
import type { Seed } from "../types";
import { compareStores, type Catalog } from "./costing";
import { ingredientDrawingFor } from "./drawings";
import { cheaperAt, priceWeek } from "./prices";

const seed = seedJson as Seed;
const catalog: Catalog = {
  products: new Map(seed.products.map((p) => [p.key, p])),
  recipes: new Map(seed.recipes.map((r) => [r.id, r])),
  basis: "today",
};

describe("priceWeek", () => {
  it("compares this week until Thursday", () => {
    expect(priceWeek("2026-12-21")).toEqual({ monday: "2026-12-21", next: false }); // Monday
    expect(priceWeek("2026-12-24")).toEqual({ monday: "2026-12-21", next: false }); // Thursday
  });
  it("compares next week from Friday on", () => {
    expect(priceWeek("2026-12-25")).toEqual({ monday: "2026-12-28", next: true }); // Friday
    expect(priceWeek("2026-12-27")).toEqual({ monday: "2026-12-28", next: true }); // Sunday
  });
});

describe("cheaperAt", () => {
  const plan = seed.recipes.slice(0, 12).map((r) => ({ recipeId: r.id, batches: 1 }));
  const comparison = compareStores(plan, catalog);

  it("lists the biggest savings first, four at most, each really cheaper there", () => {
    for (const at of ["checkers", "woolworths"] as const) {
      const rows = cheaperAt(comparison, at);
      expect(rows.length).toBeLessThanOrEqual(4);
      for (let i = 1; i < rows.length; i++) expect(rows[i - 1].saving).toBeGreaterThanOrEqual(rows[i].saving);
      for (const r of rows) {
        const row = comparison.byProduct.get(r.item.product.key)!;
        expect(r.cheaper).toBe(row[at]);
        expect(r.dearer - r.cheaper).toBeCloseTo(r.saving, 6);
        expect(r.saving).toBeGreaterThan(0);
      }
    }
    expect(cheaperAt(comparison, "checkers").length).toBeGreaterThan(0);
  });

  it("never lists a product with no Checkers match", () => {
    const keys = cheaperAt(comparison, "woolworths", 99).map((r) => r.item.product.key);
    for (const k of keys) expect(catalog.products.get(k)!.checkers?.match).not.toBe("none");
  });
});

describe("ingredientDrawingFor", () => {
  it("draws the ingredient, not things made from it", () => {
    expect(ingredientDrawingFor("Baby Spinach")).toMatch(/ingredient-spinach\.svg$/);
    expect(ingredientDrawingFor("Brown Onions 1 kg")).toMatch(/ingredient-onion\.svg$/);
    expect(ingredientDrawingFor("Rice Vinegar")).toBeUndefined();
    expect(ingredientDrawingFor("Chicken Stock")).toBeUndefined();
    expect(ingredientDrawingFor("Dijon Mustard")).toBeUndefined();
  });
});
