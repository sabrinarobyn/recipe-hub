import { LAPTOP, useMedia } from "../lib/useMedia";
import { useState, type ReactNode } from "react";
import type { Open } from "../App";
import { buildShoppingList, lineCost, offerFor, shoppingEstimate, STORE_NAMES, usageEstimate } from "../lib/costing";
import { qty, rand, randTotal, slugify, uid } from "../lib/format";
import { editState, seedRecipeIds, useApp, useNutrition } from "../lib/store";
import { productMacros, scaleMacros } from "../lib/nutrition";
import { NutritionBlock } from "./Nutrition";
import type { IngredientLine } from "../types";
import { BatchStepper, Icon, Modal } from "./ui";
import { PhotoField, photoError, Thumb } from "./Photo";
import { clashes } from "../lib/drawings";
import { MemberChip } from "./Profiles";
import { formatStars, ReviewsSection, useReviews } from "./Reviews";
import { kcal } from "./Nutrition";

type DetailProps = { id: string; open: Open; onClose: () => void };

export function RecipeDetail(props: DetailProps) {
  // Following a subrecipe link starts a fresh review and batch scale.
  return <RecipePage key={props.id} {...props} />;
}

function RecipePage({ id, open, onClose }: DetailProps) {
  const { catalog, data, actions, photos, canEditRecipe, canSetMainPhoto, authorOf, account } = useApp();
  const canEdit = canEditRecipe(id);
  const author = authorOf(id);
  const nutrition = useNutrition();
  const reviews = useReviews();
  const [scale, setScale] = useState(1);
  const wide = useMedia(LAPTOP);
  const recipe = catalog.recipes.get(id);
  if (!recipe) return null;
  const n = nutrition.get(id)!;
  const store = catalog.store ?? "woolworths";
  // Scale ingredients before rounding to packs. From-scratch costs ignore Pantry stock.
  const atStore = (store: "woolworths" | "checkers") => {
    const list = buildShoppingList([{ recipeId: id, batches: scale }], { ...catalog, store });
    return { used: usageEstimate(list), shop: shoppingEstimate(list) };
  };
  const costs = { woolworths: atStore("woolworths"), checkers: atStore("checkers") };
  const { used } = costs[store];
  const state = editState(data.recipeEdits, seedRecipeIds, id);
  const usedBy = catalog.recipeList.filter((r) => r.lines.some((l) => l.kind === "recipe" && l.recipeId === id));

  const duplicate = () => {
    let name = `${recipe.name} (copy)`;
    let n = 2;
    while (catalog.recipeList.some((r) => r.name === name)) name = `${recipe.name} (copy ${n++})`;
    const newId = `${slugify(name)}-${uid().slice(0, 4)}`;
    actions.saveRecipe({ ...recipe, id: newId, name, lines: recipe.lines.map((l) => ({ ...l, id: uid() })) });
    if (photos[id]) actions.setPhoto(newId, photos[id]).catch(() => {});
    open.notify(`Made a copy: ${name}`);
    open.recipe(newId);
  };

  const headingId = `recipe-title-${id}`;
  const scaled = (v: number) => v * scale;
  const reviewSummary = reviews.enabled ? reviews.summaries.get(id) : undefined;

  const stats = (
  <div className="rc-stats">
    <div className="rc-stat" style={{ background: "var(--sky)" }}>
      <span>Cost · {STORE_NAMES[store]}</span>
      <strong>{randTotal(used)}</strong>
    </div>
    <div className="rc-stat" style={{ background: "var(--lime)" }}>
      <span>{n.perServing ? "A serving" : "Whole recipe"}</span>
      <strong>{kcal((n.perServing ?? n.total).kcal)}</strong>
    </div>
    {reviewSummary ? (
      <div className="rc-stat rc-stat-dark" style={{ background: "var(--olive)" }}>
        <span>Rated</span>
        <strong>{formatStars(reviewSummary.average)} of 5</strong>
      </div>
    ) : (
      n.servings &&
      n.servings > 1 && (
        <div className="rc-stat rc-stat-dark" style={{ background: "var(--olive)" }}>
          <span>Per serving</span>
          <strong>{rand(used == null ? null : used / (n.servings * scale))}</strong>
        </div>
      )
    )}
  </div>
  );

  return (
    <Modal
      wide
      className="modal-recipe"
      labelledBy={headingId}
      title={recipe.name}
      onClose={onClose}
      footer={
        wide ? undefined : (
          <button className="rc-add" onClick={() => open.addToPlan(id, undefined, scale)}>
            Add to week
          </button>
        )
      }
    >
      <div className="rc-hero">
        <button className="rc-back" onClick={onClose} aria-label="Close">
          <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
            <path d="M19 12H5m6-6-6 6 6 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <h2 className="rc-title" id={headingId}>
          {recipe.name}
        </h2>
        <p className="rc-kicker">
          {recipe.category}
          {recipe.yield ? ` · ${recipe.yield}` : ""}
        </p>
        {wide && stats}
        <span className={`rc-dish${clashes(recipe.id, "var(--pink)") ? " has-ring" : ""}`} aria-hidden="true">
          <Thumb recipe={recipe} />
        </span>
      </div>

      <div className="rc-sheet">
        {!wide && stats}

        <section className="rc-col rc-col-ingredients" aria-label="Ingredients">
        <div className="rc-for">
          <h3>{n.servings ? `For ${fmtServings(n.servings * scale)}` : `Making ×${fmtServings(scale)}`}</h3>
          <BatchStepper value={scale} onChange={setScale} />
        </div>
        {scale !== 1 && (
          <p className="hint rc-scale-note">
            Amounts and costs below are for ×{fmtServings(scale)}. <button className="text-link" onClick={() => setScale(1)}>Back to as written</button>
          </p>
        )}

        <ul className="rc-ingredients">{recipe.lines.map(renderLine)}</ul>
        <p className="rc-total">
          <span>Whole recipe{scale !== 1 ? ` ×${fmtServings(scale)}` : ""}</span>
          <span className="num">
            {Math.round(scaled(n.total.kcal))} kcal · {randTotal(used)}
          </span>
        </p>
        {wide && (
          <button className="rc-add rc-add-inline" onClick={() => open.addToPlan(id, undefined, scale)}>
            Add to week
          </button>
        )}
        </section>

        {recipe.notes && (
          <section className="rc-col rc-col-method rc-step" style={{ background: "var(--sky)" }} aria-label="Method">
            <h3>Method</h3>
            <p>{recipe.notes}</p>
          </section>
        )}

        <div className="rc-more">

        <div className="rc-meta">
          {account ? (
            <span className="recipe-author">
              {author ? (
                <>
                  <span className="hint">Added by</span> <MemberChip userId={author} />
                </>
              ) : (
                <span className="hint">From the original collection</span>
              )}
            </span>
          ) : (
            state && <span className={`badge badge-${state}`}>{state === "new" ? "Your recipe" : "Edited by you"}</span>
          )}
          {recipe.link && (
            <a className="ext-link" href={recipe.link} target="_blank" rel="noreferrer">
              <Icon name="link" size={15} /> Original post
            </a>
          )}
        </div>

        <CostBlock costs={costs} store={store} scale={scale} />
        <NutritionBlock n={{
          ...n,
          total: scaleMacros(n.total, scale),
          servings: n.servings && n.servings * scale,
        }} />

        {canSetMainPhoto(id) && (
          <section className="cb-block rc-photo" aria-label="Photo">
            <h2 className="cb-block-title">Photo</h2>
            <PhotoField
              recipe={recipe}
              url={photos[id]}
              notify={open.notify}
              onChange={async (url) => {
                try {
                  await actions.setPhoto(id, url);
                  open.notify(url ? "Photo saved" : "Photo removed");
                } catch (e) {
                  open.notify(photoError(e));
                }
              }}
            />
          </section>
        )}

        <ReviewsSection recipeId={id} notify={open.notify} />
        {canEdit && (
          <div className="rc-actions">
            <button className="cb-btn cb-btn-quiet" onClick={() => open.editRecipe(recipe)}>
              Change recipe
            </button>
            <button className="cb-btn cb-btn-quiet" onClick={duplicate}>
              Make a copy
            </button>
          </div>
        )}
        {usedBy.length > 0 && (
          <p className="hint">
            Used as an ingredient in{" "}
            {usedBy.map((r, i) => (
              <span key={r.id}>
                {i > 0 && ", "}
                <button className="text-link" onClick={() => open.recipe(r.id)}>
                  {r.name}
                </button>
              </span>
            ))}
            .
          </p>
        )}
        </div>
      </div>
    </Modal>
  );

  function renderLine(line: IngredientLine, i: number) {
    const cost = lineCost(line, catalog);
    const text = line.text.replace(/ \(part \d+\)$/, "");
    const isPart = text !== line.text;
    const tile = TILES[i % TILES.length];
    // The tile shows the first letter of what's bought (or the ingredient's first word), not its amount.
    const tileName =
      (line.kind === "product" && line.productKey && catalog.products.get(line.productKey)?.name) ||
      (line.kind === "recipe" && line.recipeId && catalog.recipes.get(line.recipeId)?.name) ||
      text;
    const letter = (tileName.match(/[A-Za-zÀ-ÿ]/)?.[0] ?? "•").toUpperCase();
    const row = (name: ReactNode, detail: ReactNode, amount: ReactNode, numbers: ReactNode, extra = "") => (
      <li key={line.id} className={`rc-line${extra}`}>
        <span className="rc-tile" style={{ background: tile }} aria-hidden="true">
          {letter}
        </span>
        <span className="rc-line-text">
          <span className="rc-line-name">{name}</span>
          {detail && <span className="rc-line-detail">{detail}</span>}
        </span>
        <span className="rc-line-end">
          {amount && <span className="rc-qty">{amount}</span>}
          <span className="rc-line-nums">{numbers}</span>
        </span>
      </li>
    );
    if (line.kind === "basic" || line.kind === "missing") {
      return row(
        text,
        line.kind === "basic" ? "Pantry basic, not costed" : line.note || "Not sold at Woolworths",
        null,
        "–",
        ` line-${line.kind}`,
      );
    }
    if (line.kind === "recipe") {
      const sub = line.recipeId ? catalog.recipes.get(line.recipeId) : undefined;
      const batches = scaled(line.qty ?? 1);
      return row(
        text,
        sub ? (
          <button className="text-link" onClick={() => open.recipe(sub.id)}>
            {sub.name}
          </button>
        ) : (
          <span className="flag flag-bad">Recipe missing</span>
        ),
        `${fmtServings(batches)} batch${batches === 1 ? "" : "es"}`,
        <>
          {sub ? `${Math.round(nutrition.get(sub.id)!.total.kcal * batches)} kcal · ` : ""}
          {rand(cost == null ? null : scaled(cost))}
        </>,
      );
    }
    const product = line.productKey ? catalog.products.get(line.productKey) : undefined;
    const offer = product ? offerFor(product, store, catalog.basis) : undefined;
    const k = lineKcal(product, line.qty);
    return row(
      isPart ? <span className="muted">↳ also</span> : text,
      product && offer ? (
        <>
          {offer.name}
          {line.substitute && <span className="flag flag-warn">Substitute</span>}
          {offer.promo && <span className="flag flag-promo">On promo</span>}
          {offer.fallback && <span className="flag flag-warn">Woolworths item</span>}
          {line.note && <span className="line-note">{line.note}</span>}
        </>
      ) : (
        <span className="flag flag-bad">No product chosen</span>
      ),
      product && line.qty ? qty(scaled(line.qty), product.unit) : null,
      <>
        {k !== "–" ? `${Math.round(Number(k) * scale)} kcal · ` : ""}
        {rand(cost == null ? null : scaled(cost))}
      </>,
      line.substitute ? " line-sub" : "",
    );
  }
}

/** Ingredient tiles take the block colours in turn, so neighbours never match. */
const TILES = ["var(--pink)", "var(--sky)", "var(--lime)", "var(--sand)"];

type Costs = Record<"woolworths" | "checkers", { used: number | null; shop: number | null }>;

/** Which store is cheaper for this recipe, with a bar for each, counting only what the recipe uses. */
function CostBlock({ costs, store, scale }: { costs: Costs; store: "woolworths" | "checkers"; scale: number }) {
  const w = costs.woolworths.used;
  const c = costs.checkers.used;
  let headline: string;
  if (w != null && c != null && Math.abs(w - c) >= 0.5) headline = `${randTotal(Math.abs(w - c))} cheaper at ${STORE_NAMES[w < c ? "woolworths" : "checkers"]}`;
  else if (w != null && c != null) headline = "About the same at both";
  else if (costs[store].used != null) headline = `${randTotal(costs[store].used)} at ${STORE_NAMES[store]}`;
  else headline = "Some prices are missing";
  const max = Math.max(w ?? 0, c ?? 0, 0.01);
  const shop = costs[store].shop;
  return (
    <section className="cb-block cb-sky rc-costs" aria-label="Cost at each store">
      <h2 className="cb-block-title">{headline}</h2>
      <ul className="rc-bars">
        {(["woolworths", "checkers"] as const).map((st) => {
          const v = costs[st];
          const other = costs[st === "woolworths" ? "checkers" : "woolworths"];
          const cheaper = v.used != null && other.used != null && other.used - v.used >= 0.5;
          return (
            <li key={st} className={`rc-store${st === store ? " is-current" : ""}`}>
              <span className="rc-store-row">
                <span className="rc-store-name">
                  {STORE_NAMES[st]}
                  {st === store && ", your store"}
                  {cheaper && <span className="rc-cheaper">Cheaper</span>}
                </span>
                <strong className="num">{randTotal(v.used)}</strong>
              </span>
              {v.used != null && (
                <span className="pr-bar" aria-hidden="true">
                  <span style={{ width: `${Math.max(4, (v.used / max) * 100)}%` }} />
                </span>
              )}
              <span className="num rc-scratch">{randTotal(v.shop)} from scratch, in full packs</span>
            </li>
          );
        })}
      </ul>
      <p className="rc-cost-note">
        This counts only what the recipe uses{scale !== 1 ? ` at ×${fmtServings(scale)}` : ""}.
        {shop != null ? ` Buying every full pack costs ${randTotal(shop)} at ${STORE_NAMES[store]}.` : " Some prices are missing, so there’s no full-pack total."}
      </p>
    </section>
  );
}

function fmtServings(v: number): string {
  if (Number.isInteger(v)) return String(v);
  const whole = Math.floor(v);
  const frac = v - whole;
  const f = Math.abs(frac - 0.5) < 0.01 ? "½" : Math.abs(frac - 0.25) < 0.01 ? "¼" : Math.abs(frac - 0.75) < 0.01 ? "¾" : null;
  return f ? `${whole || ""}${f}` : String(Math.round(v * 10) / 10);
}

function lineKcal(product: Parameters<typeof productMacros>[0] | undefined, amount: number | null | undefined): string {
  if (!product || !amount) return "–";
  const m = productMacros(product, amount);
  return m ? String(Math.round(m.kcal)) : "–";
}
