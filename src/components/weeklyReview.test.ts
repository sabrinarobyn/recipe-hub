import { describe, expect, it } from "vitest";
import type { PlanEntry } from "../types";
import { mealsToRate, nextWeekChecks } from "./WeeklyReview";

const meal = (id: string, date: string, recipeId: string, slot: PlanEntry["slot"] = "dinner"): PlanEntry => ({ id, date, slot, recipeId, batches: 1 });

describe("Weekly review", () => {
  const plan = [
    meal("a", "2026-12-21", "pie"),
    meal("b", "2026-12-22", "orzo"),
    meal("c", "2026-12-23", "pie"),
    meal("d", "2026-12-24", "soup"),
    meal("e", "2026-12-22", "oats", "breakfast"),
  ];

  it("rates the meals marked Cooked, one per recipe", () => {
    const cooked = new Set(["a", "c", "e"]);
    const r = mealsToRate(plan, "2026-12-21", (id) => cooked.has(id), "2026-12-27");
    expect(r.cooked).toBe(true);
    expect(r.entries.map((e) => e.recipeId)).toEqual(["pie", "oats"]);
  });

  it("with nothing marked Cooked, rates the planned dinners that have passed", () => {
    const r = mealsToRate(plan, "2026-12-21", () => false, "2026-12-23");
    expect(r.cooked).toBe(false);
    expect(r.entries.map((e) => e.recipeId)).toEqual(["pie", "orzo"]);
  });

  it("finds next week's first day without dinner, and a dinner repeated from this week", () => {
    const next = [...plan, meal("n1", "2026-12-28", "soup"), meal("n2", "2026-12-29", "fish"), meal("n3", "2026-12-30", "orzo")];
    const checks = nextWeekChecks(next, "2026-12-21");
    expect(checks.next).toBe("2026-12-28");
    expect(checks.emptyDay).toBe("2026-12-31");
    expect(checks.repeat?.entry.id).toBe("n1");
    expect(checks.repeat?.before.id).toBe("d");
  });

  it("a full week with no repeats has nothing to fix", () => {
    const days = ["28", "29", "30", "31"].map((d, i) => meal(`x${i}`, `2026-12-${d}`, `new${i}`));
    const jan = ["01", "02", "03"].map((d, i) => meal(`y${i}`, `2027-01-${d}`, `jan${i}`));
    const checks = nextWeekChecks([...plan, ...days, ...jan], "2026-12-21");
    expect(checks.emptyDay).toBeNull();
    expect(checks.repeat).toBeNull();
  });
});
