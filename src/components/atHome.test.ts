import { expect, test } from "vitest";
import { atHome } from "./PantrySuggestions";

test("the cook list says how many of a recipe's products are at home in one short line", () => {
  const line = atHome({ recipeId: "r", coverage: 0.5, uses: [{ productKey: "a", amount: 1 }, { productKey: "b", amount: 1 }], buy: ["b", "c", "d"] });
  expect(line).toBe("2 of 4 at home");
});
