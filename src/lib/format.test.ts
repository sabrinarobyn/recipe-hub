import { describe, expect, it } from "vitest";
import { rand, randTotal } from "./format";

describe("money", () => {
  it("single prices keep their cents", () => {
    expect(rand(35.99)).toBe("R\u00a035.99");
  });

  it("totals are rounded, with a non-breaking space between thousands", () => {
    expect(randTotal(236.6)).toBe("R237");
    expect(randTotal(3234.4)).toBe("R3\u00a0234");
    expect(randTotal(null)).toBe("–");
  });
});
