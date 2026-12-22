import { expect, test } from "vitest";
import { recipeMailto } from "./emailRecipe";

test("the email link keeps the + in the address and escapes the outline", () => {
  const link = recipeMailto("kitchen+recipes@example.com");
  expect(link).toMatch(/^mailto:kitchen%2Brecipes@example\.com\?subject=Recipe%20for%20Recipe%20Hub&body=/);
  const url = new URL(link);
  expect(decodeURIComponent(url.pathname)).toBe("kitchen+recipes@example.com");
  expect(url.searchParams.get("body")).toContain("Ingredients:\r\n");
});
