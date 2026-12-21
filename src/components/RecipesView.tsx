import { useMemo, useState } from "react";
import type { Open } from "../App";
import { rand } from "../lib/format";
import { STORE_NAMES } from "../lib/costing";
import { editState, seed, seedRecipeIds, useApp, useNutrition, useSummaries } from "../lib/store";
import { kcal } from "./Nutrition";
import { ConfirmButton, Icon } from "./ui";
import { Thumb } from "./Photo";
import { ReviewBadge, useReviews } from "./Reviews";
import { byReviews } from "../lib/kitchen";
import { addDays, today } from "../lib/dates";
import { LAPTOP, useMedia } from "../lib/useMedia";
import type { Recipe } from "../types";
import { clashes } from "../lib/drawings";

/** Recipe cards take the block colours in turn: two columns, so a cycle of five keeps neighbours apart. */
const CARD_COLOURS = ["var(--lime)", "var(--olive)", "var(--pink)", "var(--sand)", "var(--sky)"];

type Sort = "name" | "cheap" | "dear" | "shop" | "kcal" | "protein" | "reviews";

export function RecipesView({ open }: { open: Open }) {
  const { catalog, data, actions, canEditBook, canAddRecipes, canEditRecipe } = useApp();
  const summaries = useSummaries();
  const nutrition = useNutrition();
  const reviews = useReviews();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string>("All");
  const [sort, setSort] = useState<Sort>("name");
  const wide = useMedia(LAPTOP);

  /** On laptop, tonight's dinner comes first and large, with the next two planned dinners beside it. */
  const upNext = useMemo(() => {
    const t = today();
    const end = addDays(t, 6);
    const dinners = data.plan
      .filter((e) => e.date >= t && e.date <= end && catalog.recipes.has(e.recipeId))
      .sort((a, b) => a.date.localeCompare(b.date) || Number(b.slot === "dinner") - Number(a.slot === "dinner"));
    const tonight = dinners.find((e) => e.date === t && e.slot === "dinner");
    if (!tonight) return null;
    const seen = new Set([tonight.recipeId]);
    const next: Recipe[] = [];
    for (const e of dinners)
      if (e.slot === "dinner" && e.date > t && !seen.has(e.recipeId) && next.length < 2) {
        seen.add(e.recipeId);
        next.push(catalog.recipes.get(e.recipeId)!);
      }
    return { tonight: catalog.recipes.get(tonight.recipeId)!, next };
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

  const remove = (id: string, name: string) => {
    actions.deleteRecipe(id);
    open.notify(`Removed ${name}`);
  };

  const avg = useMemo(() => {
    const prices = [...summaries.values()]
      .filter((summary) => summary.fallbacks === 0)
      .map((summary) => summary.perMake)
      .filter((price) => price != null);
    return prices.length ? prices.reduce((sum, price) => sum + price, 0) / prices.length : null;
  }, [summaries]);

  let cardIndex = 0;
  const card = (r: Recipe, eyebrow?: string) => {
    const s = summaries.get(r.id)!;
    const n = nutrition.get(r.id)!;
    const state = editState(data.recipeEdits, seedRecipeIds, r.id);
    const bg = eyebrow ? "var(--pink)" : CARD_COLOURS[cardIndex++ % CARD_COLOURS.length];
    return (
      <li key={r.id} className={`rl-card${bg === "var(--olive)" ? " on-dark" : ""}${eyebrow ? " rl-feature" : ""}`} style={{ background: bg }}>
        <button className="rl-open" onClick={() => open.recipe(r.id)}>
          {eyebrow && <span className="rl-eyebrow">{eyebrow}</span>}
          <span className="rl-name">{r.name}</span>
          <span className="rl-meta">
            <span>{kcal((n.perServing ?? n.total).kcal)}</span>
            <ReviewBadge recipeId={r.id} />
            <span className="num">{rand(s.perMake)}</span>
          </span>
          <span className="rl-flags">
            {state && <span className={`badge badge-${state}`}>{state === "new" ? "Yours" : "Edited"}</span>}
            {s.substitutes > 0 && <span className="flag flag-warn">{s.substitutes} substitute{s.substitutes > 1 ? "s" : ""}</span>}
            {s.missing > 0 && <span className="flag flag-bad">{s.missing} not at Woolies</span>}
            {s.problems > 0 && <span className="flag flag-bad">{s.problems} not costed</span>}
          </span>
          <span className={`rl-dish${clashes(r.id, bg) ? " has-ring" : ""}`} aria-hidden="true">
            <Thumb recipe={r} />
          </span>
        </button>
        <span className="rl-tools">
          <button className="rl-tool" onClick={() => open.addToPlan(r.id)} aria-label={`Add ${r.name} to the week`} title="Add to the week">
            <Icon name="plus" size={18} />
          </button>
          {canEditRecipe(r.id) && (
            <ConfirmButton
              className="rl-tool row-remove"
              confirmLabel="Remove?"
              ariaLabel={`Remove ${r.name}`}
              onConfirm={() => remove(r.id, r.name)}
            >
              <Icon name="trash" size={16} />
            </ConfirmButton>
          )}
        </span>
      </li>
    );
  };
  const showUpNext = wide && upNext && !query.trim() && category === "All";

  return (
    <section className="view rl">
      <div className="rl-head">
        <h1>Recipes</h1>
        {canAddRecipes && (
          <button className="rl-new" onClick={() => open.editRecipe("new")} aria-label="Add a recipe" title="Add a recipe">
            <Icon name="plus" size={26} />
            <span className="rl-new-label">Add a recipe</span>
          </button>
        )}
      </div>
      <p className="rl-lede">
        {catalog.recipeList.length} recipes. Average cost per make for recipes with full {STORE_NAMES[catalog.store ?? "woolworths"]} prices{" "}
        <strong className="num">{rand(avg)}</strong>.
      </p>

      <div className="rl-filters">
        <label className="rl-search">
          <Icon name="search" />
          <span className="sr-only">Search recipes or ingredients</span>
          <input
            id="recipe-search"
            type="search"
            placeholder="What have you got?"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
  
        <div className="rl-chips" role="group" aria-label="Category">
          {["All", ...catalog.categories].map((c) => (
            <button key={c} className="cb-pill" aria-pressed={category === c} onClick={() => setCategory(c)}>
              {c}
              <span className="rl-count">{c === "All" ? catalog.recipeList.length : (counts.get(c) ?? 0)}</span>
            </button>
          ))}
      </div>
      <label className="rl-sort">
        <span>Sort</span>
        <select id="recipe-sort" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="name">A–Z</option>
          <option value="cheap">Cost per make: low to high</option>
          <option value="dear">Cost per make: high to low</option>
          <option value="shop">Shop-from-scratch: low to high</option>
          <option value="kcal">Calories per serving: low to high</option>
          <option value="protein">Protein per serving: high to low</option>
          {reviews.enabled && <option value="reviews">Best reviewed first</option>}
        </select>
      </label>
      </div>

      {showUpNext && (
        <ul className={`rl-grid rl-upnext${upNext.next.length === 0 ? " solo" : ""}`} aria-label="Coming up this week">
          {card(upNext.tonight, "On tonight")}
          {upNext.next.map((r) => card(r))}
        </ul>
      )}

      {recipes.length === 0 ? (
        <div className="rl-empty">
          <p>No recipes match “{query}”.</p>
          <button className="cb-pill on" onClick={() => (setQuery(""), setCategory("All"))}>
            Clear filters
          </button>
        </div>
      ) : (
        <div className="recipe-groups">
          {groups.map((g) => (
            <section key={g.category} className="rl-group" aria-labelledby={`cat-${g.category}`}>
              <h2 className="rl-group-title" id={`cat-${g.category}`}>
                {g.category}
                <span className="rl-count">{g.recipes.length}</span>
              </h2>
              <ul className="rl-grid">
                {g.recipes.map((r) => card(r))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {canEditBook && removed.length > 0 && (
        <details className="removed-recipes">
          <summary>
            Removed recipes <span className="chip-count">{removed.length}</span>
          </summary>
          <ul>
            {removed.map((r) => (
              <li key={r.id}>
                <span>{r.name}</span>
                <button
                  className="btn btn-small"
                  onClick={() => (actions.resetRecipe(r.id), open.notify(`Restored ${r.name}`))}
                >
                  Restore
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
