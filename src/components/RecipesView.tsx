import { useMemo, useState } from "react";
import type { Open } from "../App";
import { randTotal } from "../lib/format";
import { STORE_NAMES } from "../lib/costing";
import { editState, seed, seedRecipeIds, useApp, useNutrition, useSummaries } from "../lib/store";
import { kcal } from "./Nutrition";
import { Icon } from "./ui";
import { Dish } from "./Photo";
import { formatStars, useReviews } from "./Reviews";
import { byReviews } from "../lib/kitchen";
import { addDays, dayName, today } from "../lib/dates";
import { LAPTOP, useMedia } from "../lib/useMedia";
import type { Recipe } from "../types";
import { Button, Empty, RoundButton } from "./blocks";

/** Category blocks take these in turn, so blocks that touch never share a colour. */
const BLOCK_COLOURS = ["cb-pink", "cb-lime", "cb-sky", "cb-sand"];

type Sort = "name" | "cheap" | "dear" | "shop" | "kcal" | "protein" | "reviews";

const SORTS: { id: Sort; label: string; order: string }[] = [
  { id: "name", label: "A to Z", order: "A to Z" },
  { id: "cheap", label: "Cheapest first", order: "cheapest first" },
  { id: "dear", label: "Dearest first", order: "dearest first" },
  { id: "shop", label: "Cheapest to shop for from scratch", order: "cheapest to shop for from scratch" },
  { id: "kcal", label: "Fewest calories first", order: "fewest calories first" },
  { id: "protein", label: "Most protein first", order: "most protein first" },
  { id: "reviews", label: "Best reviewed first", order: "best reviewed first" },
];

const plural = (n: number) => `${n} ${n === 1 ? "recipe" : "recipes"}`;

export function RecipesView({ open }: { open: Open }) {
  const { catalog, data, actions, canEditBook, canAddRecipes } = useApp();
  const summaries = useSummaries();
  const nutrition = useNutrition();
  const reviews = useReviews();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string>("All");
  const [sort, setSort] = useState<Sort>("name");
  const wide = useMedia(LAPTOP);

  /** On laptop: the next three planned dinners this week, from tonight on. */
  const upNext = useMemo(() => {
    const t = today();
    const end = addDays(t, 6);
    const dinners = data.plan
      .filter((e) => e.date >= t && e.date <= end && e.slot === "dinner" && catalog.recipes.has(e.recipeId))
      .sort((a, b) => a.date.localeCompare(b.date));
    const seen = new Set<string>();
    const out: { label: string; recipe: Recipe }[] = [];
    for (const e of dinners) {
      if (seen.has(e.recipeId) || out.length >= 3) continue;
      seen.add(e.recipeId);
      out.push({ label: e.date === t ? "Tonight" : dayName(e.date, "long"), recipe: catalog.recipes.get(e.recipeId)! });
    }
    return out;
  }, [data.plan, catalog]);

  const recipes = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = catalog.recipeList.filter((r) => {
      if (category !== "All" && r.category !== category) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.lines.some((l) => l.text.toLowerCase().includes(q)) ||
        r.lines.some((l) => l.productKey && catalog.products.get(l.productKey)?.name.toLowerCase().includes(q))
      );
    });
    const cost = (id: string) => summaries.get(id)!;
    const reviewed = byReviews(reviews.summaries);
    return list.sort((a, b) => {
      if (sort === "reviews" && reviews.enabled) return reviewed(a.id, b.id) || a.name.localeCompare(b.name);
      if (sort === "cheap" || sort === "dear" || sort === "shop") {
        const field = sort === "shop" ? "shop" : "perMake";
        const x = cost(a.id)[field];
        const y = cost(b.id)[field];
        if (x == null || y == null) return Number(x == null) - Number(y == null);
        return sort === "dear" ? y - x : x - y;
      }
      const per = (id: string) => {
        const n = nutrition.get(id)!;
        return n.perServing ?? n.total;
      };
      if (sort === "kcal") return per(a.id).kcal - per(b.id).kcal;
      if (sort === "protein") return per(b.id).protein - per(a.id).protein;
      return a.name.localeCompare(b.name);
    });
  }, [catalog, summaries, nutrition, reviews, query, category, sort]);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of catalog.recipeList) m.set(r.category, (m.get(r.category) ?? 0) + 1);
    return m;
  }, [catalog]);

  /** The filtered recipes under their category headings, in the book's category order. */
  const groups = useMemo(() => {
    const byCat = new Map<string, typeof recipes>();
    for (const r of recipes) byCat.set(r.category, [...(byCat.get(r.category) ?? []), r]);
    const order = [...catalog.categories, ...[...byCat.keys()].filter((c) => !catalog.categories.includes(c))];
    return order.filter((c) => byCat.has(c)).map((c) => ({ category: c, recipes: byCat.get(c)! }));
  }, [recipes, catalog]);

  /** Built-in recipes that were removed, so they can be brought back. */
  const removed = useMemo(() => seed.recipes.filter((r) => data.recipeEdits[r.id] === null), [data.recipeEdits]);

  const avg = useMemo(() => {
    const prices = [...summaries.values()]
      .filter((summary) => summary.fallbacks === 0)
      .map((summary) => summary.perMake)
      .filter((price) => price != null);
    return prices.length ? prices.reduce((sum, price) => sum + price, 0) / prices.length : null;
  }, [summaries]);

  /** One facts line: calories a serving, then the cost of a serving, or a status in words in its place. */
  const factsFor = (r: Recipe) => {
    const s = summaries.get(r.id)!;
    const n = nutrition.get(r.id)!;
    const cal = kcal((n.perServing ?? n.total).kcal);
    const state = editState(data.recipeEdits, seedRecipeIds, r.id);
    const review = reviews.enabled ? reviews.summaries.get(r.id) : undefined;
    let second: string;
    // When sorted by a figure, the row shows that figure so the order makes sense.
    if (sort === "reviews" && review) second = `${formatStars(review.average)} stars`;
    else if ((sort === "cheap" || sort === "dear") && s.perMake != null) second = `${randTotal(s.perMake)} a make`;
    else if (sort === "shop" && s.shop != null) second = `${randTotal(s.shop)} to shop for`;
    else if (sort === "protein") second = `${Math.round((n.perServing ?? n.total).protein)} g protein`;
    else if (state) second = state === "new" ? "Yours" : "Edited";
    else if (s.substitutes > 0) second = `${s.substitutes} substitute${s.substitutes > 1 ? "s" : ""}`;
    else if (s.missing > 0 || s.problems > 0 || s.perMake == null) second = "not fully priced";
    else second = r.servings ? `${randTotal(s.perMake / r.servings)} a serving` : `${randTotal(s.perMake)} a make`;
    return `${cal} · ${second}`;
  };

  const row = (r: Recipe) => (
    <li key={r.id} className="rl-row">
      <button className="rl-row-open" onClick={() => open.recipe(r.id)}>
        <span className="rl-row-pic" aria-hidden="true">
          <Dish recipe={r} />
        </span>
        <span className="rl-row-text">
          <span className="rl-row-name">{r.name}</span>
          <span className="rl-row-facts">{factsFor(r)}</span>
        </span>
      </button>
      <button className="rl-row-add" onClick={() => open.addToPlan(r.id)} aria-label={`Add ${r.name} to the week`} title="Add to the week">
        <Icon name="plus" size={20} />
      </button>
    </li>
  );

  const sortName = SORTS.find((x) => x.id === sort)!;
  const sortOptions = SORTS.filter((x) => x.id !== "reviews" || reviews.enabled).map((x) => (
    <option key={x.id} value={x.id}>
      {x.label}
    </option>
  ));
  const search = (
    <label className="rl-search">
      <Icon name="search" />
      <span className="sr-only">Search recipes or ingredients</span>
      <input
        id="recipe-search"
        type="search"
        placeholder={wide ? "Search recipes" : "Search, or type what you have"}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
    </label>
  );
  const categories = ["All", ...catalog.categories];
  const countOf = (c: string) => (c === "All" ? catalog.recipeList.length : (counts.get(c) ?? 0));

  const removedLink = canEditBook && removed.length > 0 && (
    <details className="removed-recipes rl-removed">
      <summary>Removed recipes ({removed.length})</summary>
      <ul>
        {removed.map((r) => (
          <li key={r.id}>
            <span>{r.name}</span>
            <button className="cb-btn cb-btn-in-block" onClick={() => (actions.resetRecipe(r.id), open.notify(`Restored ${r.name}`))}>
              Restore
            </button>
          </li>
        ))}
      </ul>
    </details>
  );

  const blocks =
    recipes.length === 0 ? (
      <Empty
        title="No recipes match"
        colour="sky"
        action={
          <Button kind="in-block" onClick={() => (setQuery(""), setCategory("All"))}>
            Clear filters
          </Button>
        }
      >
        Nothing matches “{query}”{category !== "All" ? ` in ${category}` : ""}. Try another word, or clear the filters.
      </Empty>
    ) : sort !== "name" ? (
      <section className="cb-block cb-pink rl-block" aria-labelledby="rl-sorted">
        <div className="rl-block-head">
          <h2 id="rl-sorted">
            {category === "All" ? "All recipes" : category}, {sortName.order}
          </h2>
          <span>{plural(recipes.length)}</span>
        </div>
        <ul className="rl-rows">{recipes.map(row)}</ul>
      </section>
    ) : (
      groups.map((g, i) => (
        <section key={g.category} className={`cb-block ${BLOCK_COLOURS[i % BLOCK_COLOURS.length]} rl-block`} aria-labelledby={`cat-${i}`}>
          <div className="rl-block-head">
            <h2 id={`cat-${i}`}>{g.category}</h2>
            <span>{plural(g.recipes.length)}</span>
          </div>
          <ul className="rl-rows">{g.recipes.map(row)}</ul>
        </section>
      ))
    );

  const lede = (
    <p className="rl-lede">
      Average cost per make for recipes with full {STORE_NAMES[catalog.store ?? "woolworths"]} prices <strong className="num">{randTotal(avg)}</strong>.
    </p>
  );

  const showUpNext = wide && upNext.length > 0 && !query.trim() && category === "All";

  return (
    <section className={`view rl rl-list${wide ? " is-wide" : ""}`}>
      <div className="rl-head">
        <h1>Recipes</h1>
        {canAddRecipes &&
          (wide ? (
            <Button kind="main" className="rl-new-wide" onClick={() => open.editRecipe("new")}>
              <Icon name="plus" size={18} /> Add a recipe
            </Button>
          ) : (
            <RoundButton icon="plus" label="Add a recipe" onClick={() => open.editRecipe("new")} />
          ))}
      </div>

      {wide ? (
        <div className="rl-layout">
          <aside className="rl-side">
            {search}
            <nav className="rl-cats" aria-label="Category">
              {categories.map((c) => (
                <button key={c} type="button" aria-pressed={category === c} onClick={() => setCategory(c)}>
                  <span>{c}</span>
                  <span>{countOf(c)}</span>
                </button>
              ))}
            </nav>
            <label className="rl-sort-wide">
              Sort
              <span className="rl-select">
                <select id="recipe-sort" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                  {sortOptions}
                </select>
                <Icon name="chevronDown" size={18} />
              </span>
            </label>
            {removedLink}
          </aside>
          <div className="rl-main">
            {showUpNext && (
              <section className="cb-block cb-olive rl-block rl-upnext" aria-labelledby="rl-upnext">
                <div className="rl-block-head">
                  <h2 id="rl-upnext">Coming up this week</h2>
                </div>
                <ul className="rl-rows rl-upnext-rows">
                  {upNext.map(({ label, recipe }) => (
                    <li key={recipe.id} className="rl-row">
                      <button className="rl-row-open" onClick={() => open.recipe(recipe.id)}>
                        <span className="rl-row-pic" aria-hidden="true">
                          <Dish recipe={recipe} />
                        </span>
                        <span className="rl-row-text">
                          <span className="rl-row-day">{label}</span>
                          <span className="rl-row-name">{recipe.name}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {blocks}
            {lede}
          </div>
        </div>
      ) : (
        <>
          {search}
          <div className="rl-chips" role="group" aria-label="Category">
            {categories.map((c) => (
              <button key={c} className="cb-pill" aria-pressed={category === c} onClick={() => setCategory(c)}>
                {c}
              </button>
            ))}
          </div>
          <div className="rl-countline">
            <span>{plural(recipes.length)}</span>
            <label className="rl-sort-quiet">
              <span className="sr-only">Sort</span>
              <select id="recipe-sort" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                {sortOptions}
              </select>
              <Icon name="chevronDown" size={18} />
            </label>
          </div>
          {blocks}
          {lede}
          {removedLink}
        </>
      )}
    </section>
  );
}
