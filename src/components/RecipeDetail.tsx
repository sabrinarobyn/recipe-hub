import { LAPTOP, useMedia } from "../lib/useMedia";
import { useState, type ReactNode } from "react";
import type { Open } from "../App";
import { buildShoppingList, lineCost, offerFor, shoppingEstimate, STORE_NAMES, usageEstimate } from "../lib/costing";
import { qty, rand, slugify, uid } from "../lib/format";
import { editState, seedRecipeIds, useApp, useNutrition } from "../lib/store";
import { productMacros } from "../lib/nutrition";
import { NutritionPanel } from "./Nutrition";
import type { IngredientLine } from "../types";
import { BatchStepper, ConfirmButton, Icon, Modal } from "./ui";
import { PhotoField, photoError, Thumb } from "./Photo";
import { clashes } from "../lib/drawings";
import { MemberChip } from "./Profiles";
import { formatStars, ReviewsSection, useReviews } from "./Reviews";
import { kcal } from "./Nutrition";

export function RecipeDetail({ id, open, onClose }: { id: string; open: Open; onClose: () => void }) {
  const { catalog, data, actions, photos, canEditBook, canEditRecipe, canSetMainPhoto, authorOf, account } = useApp();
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
      <strong>{rand(used)}</strong>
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
        <>
          {canEdit && (
            <div className="foot-left">
              {state === "edited" && canEditBook && (
                <ConfirmButton onConfirm={() => (actions.resetRecipe(id), open.notify("Restored the original recipe"))}>
                  Undo my changes
                </ConfirmButton>
              )}
              <ConfirmButton
                onConfirm={() => {
                  actions.deleteRecipe(id);
                  onClose();
                  open.notify(`Deleted ${recipe.name}`);
                }}
              >
                <Icon name="trash" /> Delete
              </ConfirmButton>
            </div>
          )}
          {canEdit && (
            <>
              <button className="btn" onClick={duplicate}>
                <Icon name="duplicate" /> Duplicate
              </button>
              <button className="btn" onClick={() => open.editRecipe(recipe)}>
                <Icon name="edit" /> Edit
              </button>
            </>
          )}
          {!wide && (
            <button className="rc-add" onClick={() => open.addToPlan(id, undefined, scale)}>
              Add to week
            </button>
          )}
        </>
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
            {Math.round(scaled(n.total.kcal))} kcal · {rand(used)}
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

        <div className="rc-costs" aria-label="Cost at each store">
          {(["woolworths", "checkers"] as const).map((st, i) => {
            const v = costs[st];
            const other = costs[st === "woolworths" ? "checkers" : "woolworths"];
            const cheaper = v.used != null && other.used != null && other.used - v.used >= 0.5;
            return (
              <div key={st} className={`rc-store${st === store ? " is-current" : ""}`} style={{ background: i === 0 ? "var(--sand)" : "var(--pink)" }}>
                <span className="rc-store-name">
                  {STORE_NAMES[st]}
                  {st === store && " · your store"}
                </span>
                <strong className="num">{rand(v.used)}</strong>
                <span>for the amount used</span>
                <span className="num">{rand(v.shop)} from scratch, in full packs</span>
                {cheaper && <span className="rc-cheaper">Cheaper</span>}
              </div>
            );
          })}
        </div>

        <NutritionPanel n={n} />

        {canSetMainPhoto(id) && (
          <div className="rc-photo">
            <h3>Photo</h3>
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
          </div>
        )}

        <ReviewsSection recipeId={id} notify={open.notify} />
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
