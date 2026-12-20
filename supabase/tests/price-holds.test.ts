import { beforeEach, describe, expect, it } from "vitest";
import { anonymous, service, signInAs, type Role } from "./members";

/** Price changes the daily Price Check held for an Editor (scripts/update-prices.ts). */
const HOLD = {
  product_key: "choc_chips",
  store: "woolworths",
  today: 199.99,
  regular: 199.99,
  was_today: 119.99,
  was_regular: 119.99,
  link: "https://www.woolworths.co.za/prod/_/A-6009195030636",
  found_on: "2026-12-20",
  dismissed: false,
};

beforeEach(async () => {
  for (const r of [await service.from("price_holds").delete().neq("product_key", ""), await service.from("price_holds").insert(HOLD)]) {
    if (r.error) throw r.error;
  }
});

const holdsNow = async () => (await service.from("price_holds").select("product_key, dismissed")).data;

describe("Held price changes", () => {
  it.each<Role>(["viewer", "editor", "admin"])("a Member with role %s can see them", async (role) => {
    const { client } = await signInAs(role);
    const { data, error } = await client.from("price_holds").select("product_key, store, today");
    expect(error).toBeNull();
    expect(data).toEqual([{ product_key: "choc_chips", store: "woolworths", today: 199.99 }]);
  });

  it("someone not signed in can't see them", async () => {
    const { data } = await anonymous().from("price_holds").select("product_key");
    expect(data).toEqual([]);
  });

  it("a Viewer can't dismiss or remove them", async () => {
    const { client } = await signInAs("viewer");
    await client.from("price_holds").update({ dismissed: true }).eq("product_key", "choc_chips");
    await client.from("price_holds").delete().eq("product_key", "choc_chips");
    expect(await holdsNow()).toEqual([{ product_key: "choc_chips", dismissed: false }]);
  });

  it.each<Role>(["editor", "admin"])("a Member with role %s can dismiss and remove them", async (role) => {
    const { client } = await signInAs(role);
    expect((await client.from("price_holds").update({ dismissed: true }).eq("product_key", "choc_chips")).error).toBeNull();
    expect(await holdsNow()).toEqual([{ product_key: "choc_chips", dismissed: true }]);
    expect((await client.from("price_holds").delete().eq("product_key", "choc_chips")).error).toBeNull();
    expect(await holdsNow()).toEqual([]);
  });

  it("no Member can add one; only the Price Check job can", async () => {
    const { client } = await signInAs("admin");
    const { error } = await client.from("price_holds").insert({ ...HOLD, product_key: "other" });
    expect(error?.code).toBe("42501");
  });
});
