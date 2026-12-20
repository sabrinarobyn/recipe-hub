import { describe, expect, it } from "vitest";
import seedJson from "../data/seed.json";
import type { Product } from "../types";
import { decide, parseCheckers, parseWoolworths, priceLink, withPrice } from "./priceCheck";

const products = seedJson.products as unknown as Product[];
const chips = products.find((p) => p.key === "choc_chips")!;
const withCheckers = products.find((p) => p.checkers?.match === "same" && p.checkers.link && p.checkers.price)!;
const LINK = "https://www.woolworths.co.za/prod/_/A-6009195030636";

/** The parts of a Woolworths product page the Price Check reads, in the shape the site serves them. */
function woolworthsPage(sale: number, list: number | "" = "") {
  const zone = (id: string) =>
    `"${id}":{"priceMin":${sale},"skuPrices":{"6009195030636":{"SalePrice":${sale},"ListPrice":${list === "" ? '""' : list}}},"priceRange":false}`;
  return `<html><head><script type="application/ld+json">{"@type":"Product","name":"x","offers":[{"@type":"Offer","price":"${sale}"}]}</script></head>
<body><script>window.__INITIAL_STATE__ = {"config":{"defaultPriceListId":"plist3620008"},"note":"a } in a string",
"productPrices":{"6009195030636":{${zone("plist3620006")},${zone("plist3620008")},"expireTime":1}}}</script></body></html>`;
}

function checkersPage(product: Record<string, unknown>) {
  return `<html><script type="application/ld+json">{"@type":"Product","offers":{"@type":"Offer","price":24.99}}</script>
<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { serverProduct: { priceFactor: 100, ...product } } } })}</script></html>`;
}

describe("reading prices from product pages", () => {
  it("reads a Woolworths price in the default price zone", () => {
    expect(parseWoolworths(woolworthsPage(119.99), LINK)).toEqual({ today: 119.99, regular: 119.99 });
  });

  it("reads a Woolworths promotion: shelf price and the price without it", () => {
    expect(parseWoolworths(woolworthsPage(99.99, 119.99), LINK)).toEqual({ today: 99.99, regular: 119.99 });
  });

  it("falls back to the structured data when the page state is missing", () => {
    const page = `<script type="application/ld+json">{"@type":"Product","offers":[{"price":"54.99"}]}</script>`;
    expect(parseWoolworths(page, LINK)).toEqual({ today: 54.99, regular: 54.99 });
  });

  it("finds nothing on a page without a price", () => {
    expect(parseWoolworths("<html>Sorry, this product is unavailable</html>", LINK)).toBeNull();
    expect(parseCheckers("<html></html>")).toBeNull();
  });

  it("reads a Checkers price", () => {
    expect(parseCheckers(checkersPage({ price: 24.99, discountedPrice: 24.99, oldPrice: 2499, isOnPromotion: false }))).toEqual({
      today: 24.99,
      regular: 24.99,
    });
  });

  it("reads a Checkers promotion", () => {
    expect(parseCheckers(checkersPage({ price: 29.99, discountedPrice: 24.99, oldPrice: 2999, isOnPromotion: true }))).toEqual({
      today: 24.99,
      regular: 29.99,
    });
  });
});

describe("which pages to read", () => {
  it("reads the Woolworths link and a matched Checkers link", () => {
    expect(priceLink(chips, "woolworths")).toBe(LINK);
    expect(priceLink(withCheckers, "checkers")).toBe(withCheckers.checkers!.link);
  });

  it("skips Checkers when there's no match, and links to other sites", () => {
    expect(priceLink(chips, "checkers")).toBeNull();
    expect(priceLink({ ...chips, link: "https://example.com/x" }, "woolworths")).toBeNull();
  });
});

describe("applying or holding a price", () => {
  it("changes nothing when the price is the same", () => {
    expect(decide(chips, "woolworths", { today: 119.99, regular: 119.99 })).toBe("same");
  });

  it("applies a change of 30% or less", () => {
    expect(decide(chips, "woolworths", { today: 129.99, regular: 129.99 })).toBe("update");
    expect(decide(chips, "woolworths", { today: 155.98, regular: 155.98 })).toBe("update");
  });

  it("holds a change of more than 30%, up or down, shelf or regular", () => {
    expect(decide(chips, "woolworths", { today: 159.99, regular: 159.99 })).toBe("hold");
    expect(decide(chips, "woolworths", { today: 59.99, regular: 119.99 })).toBe("hold");
  });

  it("applies a first price to a Product that had none", () => {
    expect(decide({ ...chips, today: null, regular: null }, "woolworths", { today: 10, regular: 10 })).toBe("update");
  });

  it("writes Woolworths prices and the date", () => {
    expect(withPrice(chips, "woolworths", { today: 99.99, regular: 119.99 }, "2026-12-21")).toEqual({
      ...chips,
      today: 99.99,
      regular: 119.99,
      updated: "2026-12-21",
    });
  });

  it("writes Checkers prices, with no regular price unless on promotion", () => {
    const p = withPrice(withCheckers, "checkers", { today: 20, regular: 20 }, "2026-12-21");
    expect(p.checkers).toEqual({ ...withCheckers.checkers, price: 20, regular: null, updated: "2026-12-21" });
    expect(p.today).toBe(withCheckers.today);
    expect(withPrice(withCheckers, "checkers", { today: 20, regular: 25 }, "2026-12-21").checkers?.regular).toBe(25);
  });
});
