import { useMemo, useRef, useState } from "react";
import { summarizeRecipe, lineCost } from "../lib/costing";
import { qty as qtyLabel, rand, randTotal, slugify, uid } from "../lib/format";
import { guessQty } from "../lib/guess";
import { buildCatalog, editState, seedRecipeIds, useApp } from "../lib/store";
import { LAPTOP, useMedia } from "../lib/useMedia";
import type { IngredientLine, LineKind, Product, Recipe } from "../types";
import { EmailRecipe } from "./EmailRecipe";
import { ProductEditor, ProductPicture } from "./PricesView";
import { Button, Chip, DeleteButton, RoundButton } from "./blocks";
import { ConfirmButton, Icon, Modal, NumberField } from "./ui";
import { Dish, photoError, usePhotoPicker } from "./Photo";
import { recipeNutrition } from "../lib/nutrition";
import { drawingFor } from "../lib/drawings";

/** The other things an ingredient can be, besides a product to buy at Woolworths. */
const OTHER_KINDS: { id: Exclude<LineKind, "product">; label: string }[] = [
  { id: "basic", label: "Already have it" },
  { id: "missing", label: "Woolworths doesn’t sell it" },
  { id: "recipe", label: "It’s another recipe" },
];

const NEW_CATEGORY = "__new__";
/** Categories shown before "More". */
const FIRST_CATEGORIES = 4;

export function RecipeEditor({
  recipe,
  onClose,
  onSaved,
  notify,
}: {
  recipe: Recipe | null;
  onClose: () => void;
  onSaved: (r: Recipe) => void;
  notify: (m: string) => void;
}) {
  const { catalog, data, actions, photos, canEditBook, canEditRecipe } = useApp();
  const wide = useMedia(LAPTOP);
  /** undefined = photo unchanged; null = remove it. */
  const [photo, setPhoto] = useState<string | null | undefined>(undefined);
  const isNew = !recipe;
  const [draft, setDraft] = useState<Recipe>(
    () =>
      recipe ?? {
        id: "",
        name: "",
        category: "Mains",
        notes: "",
        yield: "",
        link: "",
        servings: 4,
        lines: [],
      },
  );
  const [newCategory, setNewCategory] = useState("");
  const [moreCategories, setMoreCategories] = useState(() => {
    const i = catalog.categories.indexOf(recipe?.category ?? "Mains");
    return i >= FIRST_CATEGORIES;
  });
  const [creatingFor, setCreatingFor] = useState<string | null>(null);
  /** The one ingredient that's open. A new recipe starts with none, and the "next one" box. */
  const [openLine, setOpenLine] = useState<string | null>(null);
  const [nextText, setNextText] = useState("");
  const [error, setError] = useState("");
  const picker = usePhotoPicker((u) => setPhoto(u), notify);
  const photoUrl = photo === undefined ? photos[draft.id] : (photo ?? undefined);

  const set = (patch: Partial<Recipe>) => setDraft((d) => ({ ...d, ...patch }));
  const setLine = (id: string, patch: Partial<IngredientLine>) =>
    setDraft((d) => ({ ...d, lines: d.lines.map((line) => {
      if (line.id !== id) return line;
      if (patch.kind && line.kind !== patch.kind) {
        // A quantity is meaningful only in the units of its current ingredient.
        return { id, text: line.text, note: line.note, kind: patch.kind, qty: patch.kind === "recipe" ? 1 : null };
      }
      return { ...line, ...patch };
    }) }));
  const pickProduct = (line: IngredientLine, product: Product) => {
    const previous = line.productKey && catalog.products.get(line.productKey);
    const qty = previous && previous.unit !== product.unit ? null : line.qty ?? guessQty(line.text, product.unit);
    setLine(line.id, { productKey: product.key, qty });
  };
  const removeLine = (id: string) => {
    setDraft((d) => ({ ...d, lines: d.lines.filter((l) => l.id !== id) }));
    setOpenLine(null);
  };
  const moveLine = (id: string, dir: -1 | 1) =>
    setDraft((d) => {
      const i = d.lines.findIndex((l) => l.id === id);
      const j = i + dir;
      if (j < 0 || j >= d.lines.length) return d;
      const lines = [...d.lines];
      [lines[i], lines[j]] = [lines[j], lines[i]];
      return { ...d, lines };
    });
  const addLine = (text: string) => {
    const id = uid();
    setDraft((d) => ({ ...d, lines: [...d.lines, { id, text, kind: "product" }] }));
    setOpenLine(id);
    setNextText("");
  };

  // Cost the draft as if it were saved.
  const draftId = draft.id || "__draft__";
  const preview = useMemo(() => {
    const cat = buildCatalog({ ...data, recipeEdits: { ...data.recipeEdits, [draftId]: { ...draft, id: draftId } } });
    return {
      cat,
      cost: summarizeRecipe({ ...draft, id: draftId }, cat),
      nutrition: recipeNutrition({ ...draft, id: draftId }, cat),
    };
  }, [data, draft, draftId]);

  // How often each product is used, so common matches (eggs, not Easter eggs) come first.
  const popularity = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of catalog.recipeList) for (const l of r.lines) if (l.productKey) m.set(l.productKey, (m.get(l.productKey) ?? 0) + 1);
    return m;
  }, [catalog]);

  const otherRecipes = catalog.recipeList.filter((r) => r.id !== draft.id).sort((a, b) => a.name.localeCompare(b.name));

  const save = () => {
    const name = draft.name.trim();
    if (!name) return setError("Give the recipe a name.");
    let category = draft.category;
    if (category === NEW_CATEGORY) {
      category = newCategory.trim();
      if (!category) return setError("Type a name for the new category.");
      // The category list is the catalogue's (Editors); a Recipe's own category shows either way.
      if (canEditBook) actions.addCategory(category);
    }
    let id = draft.id;
    if (isNew) {
      const base = slugify(name) || "recipe";
      id = base;
      let n = 2;
      // Not the id of any Recipe, even a removed one, so a new Recipe never lands on someone else's record.
      while (catalog.recipes.has(id) || id in data.recipeEdits || seedRecipeIds.has(id)) id = `${base}-${n++}`;
    }
    const lines = draft.lines
      .filter((l) => l.text.trim() || l.productKey || l.recipeId)
      .map((l) => {
        const clean: IngredientLine = { id: l.id, text: l.text.trim() || productName(l), kind: l.kind };
        if (l.kind === "product") {
          if (l.productKey) clean.productKey = l.productKey;
          clean.qty = l.qty ?? null;
          if (l.substitute) clean.substitute = true;
        }
        if (l.kind === "recipe") {
          if (l.recipeId) clean.recipeId = l.recipeId;
          clean.qty = l.qty ?? 1;
        }
        if (l.note?.trim()) clean.note = l.note.trim();
        return clean;
      });
    const saved: Recipe = { ...draft, id, name, category, lines, notes: draft.notes.trim(), yield: draft.yield.trim(), link: draft.link.trim() };
    actions.saveRecipe(saved);
    if (photo !== undefined) actions.setPhoto(id, photo).catch((e) => notify(photoError(e)));
    onSaved(saved);
  };

  function productName(l: IngredientLine) {
    if (l.kind === "product" && l.productKey) return catalog.products.get(l.productKey)?.name ?? "";
    if (l.kind === "recipe" && l.recipeId) return catalog.recipes.get(l.recipeId)?.name ?? "";
    return "";
  }


  const servings = draft.servings && draft.servings > 0 ? draft.servings : null;
  const perServing = preview.cost.perMake != null && servings ? preview.cost.perMake / servings : null;
  const kcal = (preview.nutrition.perServing ?? preview.nutrition.total).kcal;
  const state = recipe ? editState(data.recipeEdits, seedRecipeIds, recipe.id) : null;
  const canDelete = !!recipe && canEditRecipe(recipe.id);
  const categories = catalog.categories.includes(draft.category) || draft.category === NEW_CATEGORY ? catalog.categories : [...catalog.categories, draft.category];
  const shownCategories = moreCategories ? categories : categories.slice(0, FIRST_CATEGORIES);
  const stepServings = (dir: -1 | 1) => set({ servings: Math.max(1, (servings ?? 4) + dir) });
  const title = isNew ? "New recipe" : "Change recipe";

  const nameBlock = (
    <section className="cb-block cb-pink re-block" aria-label="Name and photo">
      <div className="cb-field">
        <label htmlFor="recipe-name">What’s it called?</label>
        <div className="cb-input">
          <input id="recipe-name" value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Sheet-pan Chicken & Veg" autoFocus={isNew} />
        </div>
      </div>
      <div className="re-photo">
        <span className="re-photo-pic">
          {photoUrl ? <img src={photoUrl} alt={`Photo of ${draft.name}`} /> : <Dish recipe={{ ...draft, name: draft.name || "?" }} />}
        </span>
        <div className="re-photo-text">
          <p>
            {photoUrl
              ? "Your photo shows on the recipe and the week."
              : drawingFor(draft.id)
                ? "This drawing shows until you add your own photo."
                : "Its first letter shows until you add a photo."}
          </p>
          <div className="re-photo-buttons">
            <Button kind="in-block" onClick={picker.open} disabled={picker.busy}>
              <Icon name="camera" size={18} /> {picker.busy ? "Adding…" : photoUrl ? "Change photo" : "Add a photo"}
            </Button>
            {photoUrl && (
              <Button kind="quiet" className="re-white" onClick={() => setPhoto(null)}>
                Remove
              </Button>
            )}
          </div>
        </div>
        {picker.input}
      </div>
    </section>
  );

  const servesBlock = (
    <section className="cb-block cb-sky re-block" aria-label="Serves and category">
      <div className="re-serves">
        <h2 className="cb-block-title">{servings ? `Serves ${servings}` : "How many does it serve?"}</h2>
        <div className="re-serves-buttons">
          <RoundButton icon="minus" label="One fewer" onClick={() => stepServings(-1)} disabled={(servings ?? 4) <= 1} />
          <RoundButton icon="plus" label="One more" onClick={() => stepServings(1)} />
        </div>
      </div>
      <div className="re-chips" role="group" aria-label="Category">
        {shownCategories.map((c) => (
          <Chip key={c} chosen={draft.category === c} onClick={() => set({ category: c })}>
            {c}
          </Chip>
        ))}
        {moreCategories ? (
          <Chip chosen={draft.category === NEW_CATEGORY} onClick={() => set({ category: NEW_CATEGORY })}>
            New category
          </Chip>
        ) : (
          <Chip chosen={false} onClick={() => setMoreCategories(true)}>
            More
          </Chip>
        )}
      </div>
      {draft.category === NEW_CATEGORY && (
        <div className="cb-field">
          <label htmlFor="recipe-new-category">New category name</label>
          <div className="cb-input">
            <input id="recipe-new-category" value={newCategory} onChange={(e) => setNewCategory(e.target.value)} placeholder="e.g. Kids’ lunchboxes" autoFocus />
          </div>
        </div>
      )}
      <div className="cb-field">
        <label htmlFor="recipe-yield">What it makes (optional)</label>
        <div className="cb-input">
          <input id="recipe-yield" value={draft.yield} onChange={(e) => set({ yield: e.target.value })} placeholder="e.g. 12 muffins" />
        </div>
      </div>
    </section>
  );

  const ingredients = (
    <section className="cb-block cb-lime re-block re-ingredients" aria-labelledby="re-ing-title">
      <div className="re-ing-head">
        <h2 className="cb-block-title" id="re-ing-title">
          Ingredients
        </h2>
        <span>{draft.lines.length} in all</span>
      </div>
      <ol className="re-lines">
        {draft.lines.map((line, i) => {
          const product = line.productKey ? catalog.products.get(line.productKey) : undefined;
          const sub = line.kind === "recipe" && line.recipeId ? catalog.recipes.get(line.recipeId) : undefined;
          const cost = lineCost({ ...line }, preview.cat);
          const picture = sub ? <Dish recipe={sub} /> : <ProductPicture name={product?.name ?? (line.text || "?")} />;
          if (openLine !== line.id) {
            const amount =
              line.kind === "basic"
                ? "Have it"
                : line.kind === "missing"
                  ? "Not sold"
                  : line.kind === "recipe"
                    ? `${line.qty ?? 1} batch${(line.qty ?? 1) === 1 ? "" : "es"}`
                    : product && line.qty
                      ? qtyLabel(line.qty, product.unit)
                      : "Choose";
            return (
              <li key={line.id}>
                <button type="button" className="re-line" onClick={() => setOpenLine(line.id)} aria-label={`Change ${line.text || "this ingredient"}`}>
                  <span className="cb-row-pic">{picture}</span>
                  <span className="cb-row-text">
                    <span className="re-line-text">{line.text || productName(line) || "New ingredient"}</span>
                    <span className="cb-row-facts">
                      {line.kind === "product"
                        ? (product?.name ?? "Nothing chosen to buy yet")
                        : line.kind === "recipe"
                          ? (sub?.name ?? "Choose the recipe")
                          : line.kind === "basic"
                            ? "Already in the cupboard"
                            : "Not at Woolworths"}
                      {line.substitute ? ". A swap" : ""}
                    </span>
                  </span>
                  <span className="re-line-end">
                    <strong>{amount}</strong>
                    {cost != null && (line.kind === "product" || line.kind === "recipe") && <span>{rand(cost)}</span>}
                  </span>
                </button>
              </li>
            );
          }
          return (
            <li key={line.id} className="re-open">
              <div className="re-open-head">
                <span className="cb-row-pic">{picture}</span>
                <input
                  id={`line-text-${line.id}`}
                  className="re-open-text"
                  value={line.text}
                  onChange={(e) => setLine(line.id, { text: e.target.value })}
                  placeholder="As the recipe says, e.g. 500 g baby spinach"
                  aria-label={`Ingredient ${i + 1}, as the recipe says it`}
                  autoFocus={!line.text}
                />
              </div>
              {line.kind === "product" && (
                <>
                  <span className="re-label">What do you buy?</span>
                  <ProductPicker
                    id={`line-product-${line.id}`}
                    products={catalog.productList}
                    popularity={popularity}
                    value={line.productKey}
                    initialQuery={line.text}
                    onPick={(p) => pickProduct(line, p)}
                    onCreate={() => setCreatingFor(line.id)}
                  />
                  <div className="re-amount">
                    <label className="re-qty">
                      <NumberField id={`line-qty-${line.id}`} className="" value={line.qty} onCommit={(n) => setLine(line.id, { qty: n })} placeholder="How much" ariaLabel="Amount used" />
                      <span>{product?.unit ?? ""}</span>
                    </label>
                    <strong className="re-cost">{rand(cost)}</strong>
                    <button type="button" className="re-bin" onClick={() => removeLine(line.id)} aria-label="Take this ingredient out">
                      <Icon name="trash" size={20} />
                    </button>
                  </div>
                  {product && (
                    <p className="re-hint">
                      In {product.unit === "ea" ? "how many" : product.unit}. The pack is {qtyLabel(product.packSize ?? 0, product.unit)}, so this is part of a pack.
                    </p>
                  )}
                </>
              )}
              {line.kind === "recipe" && (
                <>
                  <span className="re-label">Which recipe?</span>
                  <select
                    id={`line-recipe-${line.id}`}
                    className="re-select"
                    value={line.recipeId ?? ""}
                    onChange={(e) => setLine(line.id, { recipeId: e.target.value || undefined })}
                    aria-label="Recipe"
                  >
                    <option value="">Choose a recipe…</option>
                    {otherRecipes.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                  <div className="re-amount">
                    <label className="re-qty">
                      <NumberField id={`line-batches-${line.id}`} className="" value={line.qty ?? 1} onCommit={(n) => setLine(line.id, { qty: n ?? 1 })} ariaLabel="Batches" />
                      <span>batch</span>
                    </label>
                    <strong className="re-cost">{rand(cost)}</strong>
                    <button type="button" className="re-bin" onClick={() => removeLine(line.id)} aria-label="Take this ingredient out">
                      <Icon name="trash" size={20} />
                    </button>
                  </div>
                </>
              )}
              {(line.kind === "basic" || line.kind === "missing") && (
                <div className="re-amount">
                  <p className="re-kind-note">
                    {line.kind === "basic" ? "You keep this in the cupboard, so it isn’t costed or added to the list." : "It goes on the list to buy elsewhere, without a price."}
                  </p>
                  <button type="button" className="re-bin" onClick={() => removeLine(line.id)} aria-label="Take this ingredient out">
                    <Icon name="trash" size={20} />
                  </button>
                </div>
              )}
              <div className="re-chips re-kinds" role="group" aria-label="What is it?">
                {line.kind !== "product" && (
                  <Chip chosen={false} onClick={() => setLine(line.id, { kind: "product" })}>
                    Buy it at Woolworths
                  </Chip>
                )}
                {OTHER_KINDS.map((k) => (
                  <Chip key={k.id} chosen={line.kind === k.id} onClick={() => setLine(line.id, { kind: line.kind === k.id ? "product" : k.id })}>
                    {k.label}
                  </Chip>
                ))}
                {line.kind === "product" && (
                  <Chip chosen={!!line.substitute} onClick={() => setLine(line.id, { substitute: !line.substitute })}>
                    It’s a swap
                  </Chip>
                )}
              </div>
              <div className="cb-field">
                <label htmlFor={`line-note-${line.id}`}>Note (optional)</label>
                <div className="cb-input re-grey">
                  <input id={`line-note-${line.id}`} value={line.note ?? ""} onChange={(e) => setLine(line.id, { note: e.target.value })} placeholder="e.g. 1 onion taken as 150 g" />
                </div>
              </div>
              <div className="re-open-foot">
                <span className="re-move">
                  <button type="button" onClick={() => moveLine(line.id, -1)} disabled={i === 0} aria-label="Move up">
                    ↑
                  </button>
                  <button type="button" onClick={() => moveLine(line.id, 1)} disabled={i === draft.lines.length - 1} aria-label="Move down">
                    ↓
                  </button>
                </span>
                <Button kind="in-block" onClick={() => setOpenLine(null)}>
                  Done
                </Button>
              </div>
            </li>
          );
        })}
      </ol>
      <form
        className="re-next"
        onSubmit={(e) => {
          e.preventDefault();
          if (nextText.trim()) addLine(nextText.trim());
        }}
      >
        <button type="submit" className="re-next-add" aria-label="Add this ingredient" onClick={(e) => !nextText.trim() && (e.preventDefault(), addLine(""))}>
          <Icon name="plus" size={20} />
        </button>
        <input id="recipe-next-line" value={nextText} onChange={(e) => setNextText(e.target.value)} placeholder="Type the next one, like 2 eggs" aria-label="Next ingredient" />
      </form>
    </section>
  );

  const method = (
    <section className="cb-block cb-sand re-block" aria-labelledby="re-method-title">
      <h2 className="cb-block-title" id="re-method-title">
        How do you make it?
      </h2>
      <textarea id="recipe-notes" className="re-textarea" rows={5} value={draft.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="e.g. Bake at 180°C for 40 minutes." aria-label="Method" />
      <div className="cb-field">
        <label htmlFor="recipe-link">Where’s it from?</label>
        <div className="cb-input">
          <input id="recipe-link" value={draft.link} onChange={(e) => set({ link: e.target.value })} placeholder="Paste a link" />
        </div>
      </div>
    </section>
  );

  const totals = (
    <section className="cb-block cb-olive re-totals" aria-label="Cost and calories">
      <span>
        <strong>{perServing != null ? randTotal(perServing) : randTotal(preview.cost.perMake)}</strong>
        <span>{perServing != null ? "a serving" : preview.cost.perMake != null ? "to make" : "some prices missing"}</span>
      </span>
      <span className="re-totals-end">
        <strong>{Math.round(kcal)} kcal</strong>
        <span>{preview.nutrition.perServing ? "a serving" : "in all"}</span>
      </span>
      <p className="re-totals-note">
        {randTotal(preview.cost.perMake)} to make, {randTotal(preview.cost.shop)} buying every pack from scratch.
      </p>
    </section>
  );

  const ends = !isNew && (canDelete || (state === "edited" && canEditBook)) && (
    <div className="re-end">
      {state === "edited" && canEditBook && (
        <ConfirmButton
          className="cb-btn cb-btn-quiet"
          onConfirm={() => {
            actions.resetRecipe(recipe!.id);
            notify("Put back the original recipe");
            onClose();
          }}
        >
          Undo my changes
        </ConfirmButton>
      )}
      {canDelete && (
        <DeleteRecipe
          onConfirm={() => {
            actions.deleteRecipe(recipe!.id);
            notify(`Deleted ${recipe!.name}`);
            onClose();
          }}
        />
      )}
    </div>
  );

  return (
    <Modal
      title={title}
      onClose={onClose}
      className="pm-page re-page"
      labelledBy="re-title"
      footer={
        wide ? undefined : (
          <Button kind="main" onClick={save}>
            {isNew ? "Add recipe" : "Save recipe"}
          </Button>
        )
      }
    >
      <div className="re-head">
        {!wide && <RoundButton icon="back" label="Back without saving" onClick={onClose} />}
        <h1 className="pm-title" id="re-title">
          {title}
        </h1>
        {wide && (
          <div className="pm-head-buttons">
            <Button kind="second" onClick={onClose}>
              Cancel
            </Button>
            <Button kind="main" onClick={save}>
              {isNew ? "Add recipe" : "Save recipe"}
            </Button>
          </div>
        )}
      </div>
      {error && (
        <p className="cb-error re-error" role="alert">
          {error}
        </p>
      )}
      {wide ? (
        <div className="re-grid">
          <div className="re-col">
            {nameBlock}
            {servesBlock}
            {isNew && <EmailRecipe notify={notify} />}
          </div>
          <div className="re-col">{ingredients}</div>
          <div className="re-col">
            {method}
            {totals}
          </div>
        </div>
      ) : (
        <>
          {isNew && <EmailRecipe notify={notify} />}
          {nameBlock}
          {servesBlock}
          {ingredients}
          {method}
          {totals}
        </>
      )}
      {ends}

      {creatingFor && (
        <ProductEditor
          product={null}
          usedIn={0}
          onClose={() => setCreatingFor(null)}
          notify={() => {}}
          onCreated={(p) => {
            const line = draft.lines.find((l) => l.id === creatingFor);
            if (line) pickProduct(line, p);
          }}
        />
      )}
    </Modal>
  );
}

function DeleteRecipe({ onConfirm }: { onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  return (
    <DeleteButton onClick={() => (armed ? onConfirm() : setArmed(true))} onBlur={() => setArmed(false)}>
      {armed ? "Tap again to delete it" : "Delete this recipe"}
    </DeleteButton>
  );
}

function ProductPicker({
  id,
  products,
  popularity,
  value,
  initialQuery,
  onPick,
  onCreate,
}: {
  id: string;
  products: Product[];
  popularity: Map<string, number>;
  value?: string;
  initialQuery: string;
  onPick: (p: Product) => void;
  onCreate: () => void;
}) {
  const selected = value ? products.find((p) => p.key === value) : undefined;
  const [query, setQuery] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const isOpen = query != null;

  const matches = useMemo(() => {
    if (query == null) return [];
    const words = (query || initialQuery)
      .toLowerCase()
      .replace(/[^a-z\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !["cup", "cups", "tbsp", "tsp", "the", "and", "for", "fresh", "chopped", "diced", "sliced", "optional"].includes(w));
    if (!words.length) return products.slice(0, 40);
    const scored = products
      .map((p) => {
        const name = p.name.toLowerCase();
        const score = words.reduce((s, w) => s + (name.includes(w) ? 2 : name.includes(w.replace(/e?s$/, "")) ? 1 : 0), 0);
        return { p, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || (popularity.get(b.p.key) ?? 0) - (popularity.get(a.p.key) ?? 0) || a.p.name.localeCompare(b.p.name));
    return scored.slice(0, 40).map((x) => x.p);
  }, [query, initialQuery, products, popularity]);

  return (
    <div className="combo">
      <input
        id={id}
        ref={inputRef}
        className="input"
        value={isOpen ? query : (selected?.name ?? "")}
        placeholder="Search Woolworths products…"
        aria-label="Woolworths product"
        aria-expanded={isOpen}
        role="combobox"
        onFocus={() => setQuery("")}
        onChange={(e) => setQuery(e.target.value)}
        onBlur={() => setTimeout(() => setQuery(null), 120)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && matches[0]) {
            onPick(matches[0]);
            inputRef.current?.blur();
          }
          if (e.key === "Escape" && isOpen) {
            e.preventDefault();
            e.stopPropagation();
            setQuery(null);
            inputRef.current?.blur();
          }
        }}
      />
      {isOpen && (
        <ul className="combo-list" role="listbox">
          {query === "" && initialQuery && matches.length > 0 && <li className="combo-hint">Suggestions for “{initialQuery}”</li>}
          {matches.map((p) => (
            <li key={p.key} role="option" aria-selected={p.key === value}>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onPick(p);
                  inputRef.current?.blur();
                }}
              >
                <span>{p.name}</span>
                <span className="num muted">{rand(p.today)}</span>
              </button>
            </li>
          ))}
          {matches.length === 0 && <li className="combo-hint">No match. Try another word, or add it below.</li>}
          <li>
            <button
              type="button"
              className="combo-create"
              onMouseDown={(e) => {
                e.preventDefault();
                inputRef.current?.blur();
                onCreate();
              }}
            >
              <Icon name="plus" size={16} /> Add a new product
            </button>
          </li>
        </ul>
      )}
    </div>
  );
}
