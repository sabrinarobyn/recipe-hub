import { execFileSync } from "node:child_process";
import { beforeEach, describe, expect, it } from "vitest";
import { anonymous, service, signInAs, signInNotInvited, type Role } from "./members";

/** Recipes by email: the inbox address, and the function the scheduled task adds Recipes with. */
const ADDRESS = "kitchen+recipes@example.com";
const RECIPE = {
  name: "Gran's Tomato Soup",
  category: "Soups",
  notes: "Simmer for 30 minutes.",
  servings: 4,
  link: "https://example.com/soup",
  lines: [
    { text: "800 g tomatoes", kind: "product", productKey: "tomatoes", qty: 800 },
    { text: "salt", kind: "basic" },
  ],
};

/** The task connects as the database owner, which the REST API can't do. */
const sql = (query: string) =>
  execFileSync("psql", [import.meta.env.DB_URL, "-XAtq", "-v", "ON_ERROR_STOP=1", "-c", query], { encoding: "utf8", stdio: "pipe" }).trim();
const quote = (s: string) => `'${s.replaceAll("'", "''")}'`;
const add = (sender: string, recipe: unknown, message: string) =>
  sql(`select private.add_emailed_recipe(${quote(sender)}, ${quote(message)}, ${quote(JSON.stringify(recipe))}::jsonb)`);
let n = 0;
const message = () => `message-${Date.now()}-${++n}`;
const count = async () => (await service.from("recipes").select("id")).data!.length;

beforeEach(async () => {
  const { error } = await service.from("recipe_inbox").upsert({ only_row: true, address: ADDRESS });
  if (error) throw error;
});

describe("The inbox address", () => {
  it.each<Role>(["viewer", "editor", "admin"])("a Member with role %s can see it", async (role) => {
    const { client } = await signInAs(role);
    expect((await client.from("recipe_inbox").select("address")).data).toEqual([{ address: ADDRESS }]);
  });

  it("nobody else can see it", async () => {
    const { client } = await signInNotInvited();
    expect((await client.from("recipe_inbox").select("address")).data).toEqual([]);
    expect((await anonymous().from("recipe_inbox").select("address")).data).toEqual([]);
  });

  it("only an Admin can change it", async () => {
    const editor = await signInAs("editor");
    await editor.client.from("recipe_inbox").update({ address: "x@example.com" }).eq("only_row", true);
    expect((await service.from("recipe_inbox").select("address")).data).toEqual([{ address: ADDRESS }]);
    const admin = await signInAs("admin");
    await admin.client.from("recipe_inbox").update({ address: "x@example.com" }).eq("only_row", true);
    expect((await service.from("recipe_inbox").select("address")).data).toEqual([{ address: "x@example.com" }]);
  });
});

describe("Adding an emailed Recipe", () => {
  it("adds it with the sender as its Author, who can then change it", async () => {
    const { client, email, userId } = await signInAs("viewer");
    const id = add(email.toUpperCase(), RECIPE, message());
    const { data } = await client.from("recipes").select("id, author_id, deleted, body").eq("id", id).single();
    expect(data).toEqual({
      id,
      author_id: userId,
      deleted: false,
      body: { id, yield: "", ...RECIPE, lines: RECIPE.lines.map((l, i) => ({ id: `l${i + 1}`, ...l })) },
    });
    const renamed = await client.from("recipes").update({ body: { ...data!.body, name: "Soup" } }).eq("id", id).select("id");
    expect(renamed.data).toHaveLength(1);
  });

  it("adds an email only once, but takes two Recipes from one email", async () => {
    const { email } = await signInAs("viewer");
    const m = message();
    const id = add(email, RECIPE, m);
    expect(add(email, RECIPE, m)).toBe(id);
    expect(add(email, { ...RECIPE, name: "Bread" }, m)).not.toBe(id);
  });

  it("never replaces a Recipe, whatever id the email asks for", async () => {
    const { email } = await signInAs("viewer");
    const first = add(email, RECIPE, message());
    const second = add(email, { ...RECIPE, id: first }, message());
    expect(second).not.toBe(first);
  });

  it("refuses a sender who isn't invited", async () => {
    const { email } = await signInNotInvited();
    const before = await count();
    expect(() => add(email, RECIPE, message())).toThrow(/not_invited/);
    expect(await count()).toBe(before);
  });

  it.each([
    ["no name", { ...RECIPE, name: " " }],
    ["no ingredients", { ...RECIPE, lines: [] }],
    ["a script link", { ...RECIPE, link: "javascript:alert(1)" }],
    ["a negative amount", { ...RECIPE, lines: [{ ...RECIPE.lines[0], qty: -1 }] }],
    ["an unknown kind of ingredient", { ...RECIPE, lines: [{ text: "x", kind: "other" }] }],
  ])("refuses a Recipe with %s", async (_, recipe) => {
    const { email } = await signInAs("viewer");
    expect(() => add(email, recipe, message())).toThrow(/bad_recipe/);
  });

  it("can't be called by anyone signed in", async () => {
    const { client, email } = await signInAs("admin");
    const { error } = await client.schema("private").rpc("add_emailed_recipe", { sender: email, message_id: message(), recipe: RECIPE });
    expect(error).not.toBeNull();
  });
});
