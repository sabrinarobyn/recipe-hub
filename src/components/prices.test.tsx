// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { packsFor } from "../lib/costing";
import { AppDataProvider, seed, useApp } from "../lib/store";
import { emptyUserData, loadLocal } from "../lib/storage";
import { SettingsModal } from "./SettingsModal";
import { ProductEditor, PricesView } from "./PricesView";

let root: Root, app: ReturnType<typeof useApp>;
const notify = vi.fn();
const meal = { id: "meal", recipeId: seed.recipes[0].id, date: "2026-12-14", slot: "dinner", batches: 1 } as const;
function Screen({ mode }: { mode: string }) {
  app = useApp();
  if (mode === "product" || mode === "marrows")
    return <ProductEditor product={app.catalog.products.get(mode === "marrows" ? "baby_marrows" : "artichokes")!} notify={notify} onClose={() => {}} usedIn={1} />;
  if (mode === "csv") return <PricesView open={{ notify, goTo: vi.fn(), editRecipe: vi.fn(), recipe: vi.fn(), addToPlan: vi.fn(), changeMeal: vi.fn(), cook: vi.fn() }} />;
  return <SettingsModal onClose={() => {}} notify={notify} />;
}
async function mount(mode: string) {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root.render(
      <AppDataProvider>
        <Screen mode={mode} />
      </AppDataProvider>,
    ),
  );
}
const click = async (name: string) => {
  const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === name);
  await act(async () => b!.click());
};
const select = async (id: string, text: string) => {
  const el = document.querySelector(id)!;
  Object.defineProperty(el, "files", { value: [{ text: async () => text }] });
  await act(async () => {
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  notify.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test.each(["product", "csv"])("an accepted %s edit cannot erase an unrelated Plan on reload", async (mode) => {
  await mount(mode);
  await act(async () => app.actions.addToPlan(meal));
  if (mode === "product") {
    const el = document.querySelector("#product-unit-grams")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, "0");
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    await click("Save");
    expect(app.data.productEdits.artichokes?.gramsPerUnit).toBe(0);
  } else {
    await select("#price-import", "Key,Product,Shelf price (R),Price checked\nartichokes,Artichokes,61,14/12/2026");
    expect(app.data.productEdits.artichokes).toMatchObject({ today: 61, updated: "2026-12-14" });
  }
  expect(JSON.parse(localStorage.getItem("recipe-hub:v1")!).plan).toHaveLength(1);
  await act(async () => root.unmount());
  await mount("settings");
  await act(async () => app.actions.setStore("checkers"));
  expect(loadLocal()?.plan).toHaveLength(1);
});

test.each(["14/12/2026", "14/12/26", "14-12-2026", "2026/12/14"])(
  "a legacy CSV price checked %s does not discard a saved Plan",
  async (updated) => {
    const product = seed.products.find((p) => p.key === "artichokes")!;
    localStorage.setItem(
      "recipe-hub:v1",
      JSON.stringify({ ...emptyUserData(), plan: [meal], productEdits: { artichokes: { ...product, today: 61, updated } } }),
    );
    await mount("settings");
    await act(async () => app.actions.setStore("checkers"));
    expect(loadLocal()?.plan).toEqual([meal]);
    expect(loadLocal()?.productEdits.artichokes?.updated).toBe("2026-12-14");
  },
);

test("a legacy record with an unreadable date is never overwritten with defaults", async () => {
  const product = seed.products.find((p) => p.key === "artichokes")!;
  const original = JSON.stringify({
    ...emptyUserData(),
    plan: [meal],
    productEdits: { artichokes: { ...product, updated: "unconfirmed" } },
  });
  localStorage.setItem("recipe-hub:v1", original);
  await mount("settings");
  await act(async () => app.actions.setStore("checkers"));
  expect(localStorage.getItem("recipe-hub:v1")).toBe(original);
});

test("reconfirmation of the same price updates Price Checked", async () => {
  await mount("csv");
  const p = app.catalog.products.get("artichokes")!;
  await select("#price-import", "Key,Product,Shelf price (R),Price checked\nartichokes," + p.name + "," + p.today + ",14/12/2026");
  expect(app.catalog.products.get("artichokes")?.updated).toBe("2026-12-14");
});

test("the same import rejects invalid pack sizes for existing and new products", async () => {
  await mount("csv");
  const before = app.catalog.products.get("artichokes")!;
  await select(
    "#price-import",
    [
      "Key,Product,Pack size,Shelf price (R),Price checked",
      "artichokes,Artichokes,-10,99,14/12/2026",
      "invalid,Invalid,-10,99,14/12/2026",
      "valid,Valid,350,15,14/12/2026",
    ].join("\n"),
  );
  expect(app.catalog.products.get("artichokes")).toEqual(before);
  expect(app.catalog.products.has("invalid")).toBe(false);
  expect(app.catalog.products.get("valid")).toMatchObject({ packSize: 350, today: 15, updated: "2026-12-14" });
  expect(notify).toHaveBeenCalledWith("Updated 0 products, added 1, skipped 2 rows.");
});

test("a valid Recipe Book backup can repair an unreadable local date while preserving the Plan", async () => {
  const product = seed.products.find((p) => p.key === "artichokes")!;
  const old = { ...emptyUserData(), plan: [meal], productEdits: { artichokes: { ...product, updated: "unconfirmed" } } };
  localStorage.setItem("recipe-hub:v1", JSON.stringify(old));
  await mount("settings");
  await select("#backup-file", JSON.stringify({ ...emptyUserData(), categories: ["Repaired"] }));
  await click("Restore recipe book");
  await click("Tap again to replace the recipe book");
  expect.soft(notify).toHaveBeenCalledWith("Restored the recipe book");
  expect.soft(loadLocal()?.categories).toEqual(["Repaired"]);
  expect(JSON.parse(localStorage.getItem("recipe-hub:v1")!).plan).toEqual([meal]);
});

test.each(["n/a", "R"])("a malformed price %s does not confirm a price or set it to zero", async (price) => {
  await mount("csv");
  const previous = app.catalog.products.get("artichokes")!;
  await select("#price-import", "Key,Shelf price (R),Price checked\nartichokes," + price + ",14/12/2026");
  expect(app.catalog.products.get("artichokes")).toMatchObject({ today: previous.today, updated: previous.updated });
});
test("a nonnumeric pack size cannot create a priced one-unit pack", async () => {
  await mount("csv");
  await select("#price-import", "Key,Product,Pack size,Shelf price (R),Price checked\nfake_item,Example,unknown,50,14/12/2026");
  expect(app.catalog.products.get("fake_item")?.packSize ?? null).toBeNull();
});

test("malformed Checkers numbers skip the entire row while genuine zero and rand values still import", async () => {
  await mount("csv");
  const product = app.catalog.products.get("artichokes");
  await select(
    "#price-import",
    [
      "Key,Product,Shelf price (R),Checkers price (R),Price checked",
      "artichokes,Artichokes,44,bad,14/12/2026",
      "free,Free,0,,14/12/2026",
      "paid,Paid,R 1 250.50,,14/12/2026",
    ].join("\n"),
  );
  expect(app.catalog.products.get("artichokes")).toEqual(product);
  expect(app.catalog.products.get("free")?.today).toBe(0);
  expect(app.catalog.products.get("paid")?.today).toBe(1250.5);
});

test("do not save a truncated shelf price from a row with an extra comma", async () => {
  await mount("csv");
  const before = app.catalog.products.get("artichokes")!;
  await select("#price-import", "Key,Shelf price (R)\nartichokes,29,95");
  expect(notify).toHaveBeenCalledWith("Updated 0 products, added 0, skipped 1 row.");
  expect(app.catalog.products.get("artichokes")).toMatchObject({ today: before.today, updated: before.updated });
});
test("control: a quoted decimal comma imports intact", async () => {
  await mount("csv");
  await select("#price-import", 'Key,Shelf price (R)\nartichokes,"29,95"');
  expect(app.catalog.products.get("artichokes")?.today).toBe(29.95);
});

test("a Checkers price patch preserves regular prices and pack counts", async () => {
  const p = seed.products.find(p => p.key === "baby_marrows")!;
  const product = { ...p, checkers: { ...p.checkers!, regular: 42 } };
  localStorage.setItem("recipe-hub:v1", JSON.stringify({ ...emptyUserData(), productEdits: { baby_marrows: product } }));
  await mount("csv");
  await select("#price-import", "Key,Checkers price (R)\nbaby_marrows,36");
  const updated = app.catalog.products.get("baby_marrows")!;
  expect(updated.checkers).toMatchObject({ price: 36, regular: 42, packSize: 400, match: "same" });
  expect(packsFor(315, updated.checkers!.packSize!)).toBe(1);
  expect(updated.regular).toBe(p.regular);
});

test("an explicitly blank price clears only that column", async () => {
  await mount("csv");
  await select("#price-import", "Key,Checkers price (R)\nbaby_marrows,");
  expect(app.catalog.products.get("baby_marrows")!.checkers).toMatchObject({ price: null, packSize: 400, match: "same" });
});

test.each(["csv", "marrows"])("existing recipe and pantry quantities keep their unit after a %s edit", async mode => {
  await mount(mode);
  const before = app.catalog.products.get("baby_marrows")!;
  await act(async () => app.actions.updatePantry(() => [
    { kind: "added", productKey: before.key, id: "stock", amount: 200, at: "2026-12-20" },
  ]));
  if (mode === "csv") {
    await select("#price-import", "Key,Unit,Pack size\nbaby_marrows,kg,0.35");
    expect(notify).toHaveBeenCalledWith("Updated 0 products, added 0, skipped 1 row.");
  } else {
    const input = document.querySelector<HTMLInputElement>("#product-unit")!;
    expect(input.readOnly).toBe(true);
    await click("Save");
  }
  const product = app.catalog.products.get(before.key)!;
  expect(product).toMatchObject({ unit: "g", packSize: 350, checkers: { packSize: 400 } });
  expect(app.data.pantry).toMatchObject([{ productKey: before.key, amount: 200 }]);
  const line = app.catalog.recipes.get("5-veg-mince-freezer-base")!.lines.find(line => line.productKey === before.key)!;
  expect(line.qty).toBe(315);
  expect(packsFor(line.qty!, product.packSize!)).toBe(1);
});

test("the price comparison pairs equivalent amounts and shows the actual Checkers pack", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  await mount("csv");
  const row = [...document.querySelectorAll(".pr-table tr")].find(r => r.textContent?.includes("Baby Marrows 350 g"))!;
  const cells = [...row.querySelectorAll("td")].map(cell => cell.textContent?.replace(/\s/g, " "));
  expect(cells[1]).toBe("350 g");
  expect(cells[2]).toBe("R 32.99");
  expect(cells[3]).toContain("R 30.62");
  expect(cells[3]).toContain("R 34.99 for 400 g");
  expect(cells[4]).toBe("R 2.37 less at Checkers");
});
