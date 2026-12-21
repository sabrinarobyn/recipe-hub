import { useMemo, useState } from "react";
import { addDays, dayName, today, weekDays, weekStart } from "../lib/dates";
import { randTotal, uid } from "../lib/format";
import { cookMeal, isCooked, suggestRecipes, uncookMeal } from "../lib/kitchen";
import { useApp, useNutrition, usePantry, useSummaries } from "../lib/store";
import { LAPTOP, useMedia } from "../lib/useMedia";
import { clashes } from "../lib/drawings";
import type { PlanEntry, Recipe, Slot } from "../types";
import { defaultSlot, SLOTS } from "./AddToPlan";
import { Button, Chip, DeleteButton, Empty, RoundButton } from "./blocks";
import { kcal } from "./Nutrition";
import { Dish } from "./Photo";
import { Icon, Modal } from "./ui";

/** What the Plan a meal page is asked to do: add a meal, or change one already on the week. */
export type PlanRequest =
  | { kind: "add"; recipeId?: string; date?: string; slot?: Slot; batches?: number; /** Swap: the meal this one replaces. */ replaces?: string }
  | { kind: "change"; entryId: string };

const ROW_COLOURS = ["var(--lime)", "var(--pink)", "var(--sky)", "var(--sand)"];
const PANTRY = "Goes with your pantry";

/**
 * Plan a meal: one page that adds a meal to the week or changes one already on it.
 * On a phone, adding starts with the recipe list ("What's for Friday?") unless a
 * recipe is already chosen; on a laptop the list and the meal sit side by side.
 */
export function PlanMeal({
  request,
  week,
  onClose,
  onViewRecipe,
  notify,
}: {
  request: PlanRequest;
  week: string;
  onClose: () => void;
  onViewRecipe: (recipeId: string) => void;
  notify: (msg: string) => void;
}) {
  const { catalog, data, actions } = useApp();
  const wide = useMedia(LAPTOP);
  const t = today();
  const entry = request.kind === "change" ? data.plan.find((e) => e.id === request.entryId) : undefined;

  // Adding: the choices live here until "Add". Changing: every choice saves at once, as before.
  const startDate = request.kind === "add" ? (request.date ?? (t >= week && t <= addDays(week, 6) ? t : week)) : (entry?.date ?? t);
  const [recipeId, setRecipeId] = useState<string | null>(request.kind === "add" ? (request.recipeId ?? null) : null);
  const [cameFromList, setCameFromList] = useState(request.kind === "add" && !request.recipeId);
  const [date, setDate] = useState(startDate);
  const [slot, setSlot] = useState<Slot | null>(request.kind === "add" ? (request.slot ?? null) : null);
  const [batches, setBatches] = useState(request.kind === "add" ? (request.batches ?? 1) : 1);

  const headingId = "plan-meal-title";

  if (request.kind === "change") {
    if (!entry) return null;
    const recipe = catalog.recipes.get(entry.recipeId);
    if (!recipe) return null;
    const patch = (p: Partial<PlanEntry>) => actions.updatePlanEntry(entry.id, p);
    const cooked = isCooked(data.pantry, entry.id);
    const form = (
      <MealForm
        recipe={recipe}
        date={entry.date}
        setDate={(d) => patch({ date: d })}
        slot={entry.slot}
        setSlot={(s) => patch({ slot: s })}
        batches={entry.batches}
        setBatches={(b) => {
          patch({ batches: b });
          // A Cooked meal used what its new size uses.
          if (cooked) actions.updatePantry((h) => cookMeal(h, { ...entry, batches: b }, catalog, today()));
        }}
        before={
          <div className="pm-cooked">
            <Button
              kind="happy"
              aria-pressed={cooked}
              onClick={() => {
                if (cooked) {
                  actions.updatePantry((h) => uncookMeal(h, entry.id));
                  notify(`${recipe.name} un-marked: its ingredients are back in your pantry`);
                } else {
                  actions.updatePantry((h) => cookMeal(h, entry, catalog, today()));
                  notify(`${recipe.name} cooked: its ingredients came out of your pantry`);
                }
              }}
            >
              <Icon name="check" size={20} /> {cooked ? "Cooked. Tap to undo" : "Mark as cooked"}
            </Button>
            <p>{cooked ? "Its ingredients came out of your pantry." : "This takes the ingredients out of your pantry."}</p>
          </div>
        }
        after={
          <TakeOff
            onConfirm={() => {
              actions.removePlanEntries([entry.id]);
              notify(`Took ${recipe.name} off the week`);
              onClose();
            }}
          />
        }
      />
    );
    const buttons = (
      <>
        <Button kind="second" onClick={() => onViewRecipe(recipe.id)}>
          See recipe
        </Button>
        <Button kind="main" onClick={onClose}>
          Done
        </Button>
      </>
    );
    return (
      <Modal title={recipe.name} onClose={onClose} className="pm-page" labelledBy={headingId} footer={wide ? undefined : buttons}>
        {wide ? (
          <>
            <PageHead title={`Change ${dayName(entry.date, "long")}'s ${slotLabel(entry.slot).toLowerCase()}`}>{buttons}</PageHead>
            <div className="pm-grid pm-grid-change">
              <Hero recipe={recipe} headingId={headingId} />
              <div className="pm-side">{form}</div>
            </div>
          </>
        ) : (
          <>
            <Hero recipe={recipe} headingId={headingId} onBack={onClose} />
            {form}
          </>
        )}
      </Modal>
    );
  }

  const recipe = recipeId ? catalog.recipes.get(recipeId) : undefined;
  const chosenSlot = slot ?? (recipe ? defaultSlot(recipe.category) : "dinner");
  const question = request.date ? `What’s for ${dayName(request.date, "long")}?` : "What’s for dinner?";
  const add = () => {
    if (!recipe) return;
    actions.addToPlan({ id: uid(), date, slot: chosenSlot, recipeId: recipe.id, batches });
    if (request.replaces) actions.removePlanEntries([request.replaces]);
    notify(`${request.replaces ? "Swapped in" : "Added"} ${recipe.name} for ${dayName(date, "long")} ${slotLabel(chosenSlot).toLowerCase()}`);
    onClose();
  };
  const addLabel = `Add to ${dayName(date, "long")} ${slotLabel(chosenSlot).toLowerCase()}`;
  const choose = (id: string) => {
    setRecipeId(id);
    setCameFromList(true);
    // A meal type picked from the week (a lunch slot) stays; otherwise it follows the recipe.
    if (!request.slot) setSlot(null);
  };
  const form = recipe && <MealForm recipe={recipe} date={date} setDate={setDate} slot={chosenSlot} setSlot={setSlot} batches={batches} setBatches={setBatches} />;
  const mainButton = (
    <Button kind="main" className="pm-main" onClick={add} disabled={!recipe}>
      {recipe ? addLabel : "Pick a recipe first"}
    </Button>
  );

  if (wide)
    return (
      <Modal title={question} onClose={onClose} className="pm-page" labelledBy={headingId}>
        <PageHead title={question} id={headingId}>
          <Button kind="second" onClick={onClose}>
            Cancel
          </Button>
        </PageHead>
        <div className="pm-grid">
          <RecipeList chosen={recipeId} onChoose={choose} columns={2} />
          <div className="pm-side">
            {recipe ? (
              <>
                <Hero recipe={recipe} />
                {form}
              </>
            ) : (
              <Empty title="Pick a recipe" colour="sky">
                Choose one on the left. Then pick the day, the meal and how many it's for.
              </Empty>
            )}
            {mainButton}
          </div>
        </div>
      </Modal>
    );

  if (!recipe)
    return (
      <Modal title={question} onClose={onClose} className="pm-page" labelledBy={headingId}>
        <div className="pm-list-head">
          <RoundButton icon="back" label="Back" onClick={onClose} />
          <h1 className="pm-title" id={headingId}>
            {question}
          </h1>
        </div>
        <RecipeList chosen={null} onChoose={choose} columns={1} />
      </Modal>
    );

  return (
    <Modal title={recipe.name} onClose={onClose} className="pm-page" labelledBy={headingId} footer={mainButton}>
      <Hero recipe={recipe} headingId={headingId} onBack={cameFromList ? () => setRecipeId(null) : onClose} />
      {form}
    </Modal>
  );
}

function slotLabel(slot: Slot): string {
  return SLOTS.find((s) => s.id === slot)?.label ?? "Meal";
}

function PageHead({ title, id, children }: { title: string; id?: string; children: React.ReactNode }) {
  return (
    <div className="pm-head">
      <h1 className="pm-title" id={id}>
        {title}
      </h1>
      <div className="pm-head-buttons">{children}</div>
    </div>
  );
}

function Hero({ recipe, headingId, onBack }: { recipe: Recipe; headingId?: string; onBack?: () => void }) {
  return (
    <div className="pm-hero">
      {onBack && <RoundButton icon="back" label="Back" onClick={onBack} />}
      <h2 className="pm-hero-title" id={headingId}>
        {recipe.name}
      </h2>
      <span className={`pm-hero-dish${clashes(recipe.id, "var(--pink)") ? " has-ring" : ""}`} aria-hidden="true">
        <Dish recipe={recipe} />
      </span>
    </div>
  );
}

/** Which day, which meal and how many: the same blocks for adding and changing. */
function MealForm({
  recipe,
  date,
  setDate,
  slot,
  setSlot,
  batches,
  setBatches,
  before,
  after,
}: {
  recipe: Recipe;
  date: string;
  setDate: (d: string) => void;
  slot: Slot;
  setSlot: (s: Slot) => void;
  batches: number;
  setBatches: (b: number) => void;
  before?: React.ReactNode;
  after?: React.ReactNode;
}) {
  const summaries = useSummaries();
  const [monday, setMonday] = useState(weekStart(date));
  const t = today();
  const perMake = summaries.get(recipe.id)?.perMake;
  const amount = recipe.servings ? `For ${fmt(recipe.servings * batches)}` : `Making ×${fmt(batches)}`;
  const cost = perMake == null ? "Some prices are missing, so there's no total." : `${randTotal(perMake * batches)} in all.`;
  return (
    <div className="pm-form">
      {before}
      <section className="cb-block cb-sky pm-block" aria-labelledby="pm-day">
        <div className="pm-block-head">
          <h3 className="cb-block-title" id="pm-day">
            Which day?
          </h3>
          <span className="pm-week">
            <button className="pm-week-btn" onClick={() => setMonday(addDays(monday, -7))} aria-label="Week before">
              <Icon name="chevronLeft" size={20} />
            </button>
            <button className="pm-week-btn" onClick={() => setMonday(addDays(monday, 7))} aria-label="Week after">
              <Icon name="chevronRight" size={20} />
            </button>
          </span>
        </div>
        <div className="pm-days" role="group" aria-label="Day">
          {weekDays(monday).map((d) => (
            <button
              key={d}
              className="pm-day"
              aria-pressed={d === date}
              aria-label={`${dayName(d, "long")} ${Number(d.slice(8))}${d === t ? ", today" : ""}`}
              onClick={() => setDate(d)}
            >
              <span>{dayName(d)}</span>
              <strong>{Number(d.slice(8))}</strong>
            </button>
          ))}
        </div>
      </section>
      <section className="cb-block cb-lime pm-block" aria-labelledby="pm-meal">
        <h3 className="cb-block-title" id="pm-meal">
          Which meal?
        </h3>
        <div className="pm-slots" role="group" aria-label="Meal">
          {SLOTS.map((s) => (
            <button key={s.id} className="pm-slot" aria-pressed={s.id === slot} onClick={() => setSlot(s.id)}>
              {s.label}
            </button>
          ))}
        </div>
      </section>
      <section className="cb-block cb-sand pm-block pm-for" aria-label="How many">
        <div>
          <h3 className="cb-block-title" aria-live="polite">
            {amount}
          </h3>
          <p>{cost} Make extra for leftovers.</p>
        </div>
        <span className="pm-stepper">
          <RoundButton icon="minus" label="Make less" onClick={() => setBatches(Math.max(0.5, batches - 0.5))} disabled={batches <= 0.5} />
          <RoundButton icon="plus" label="Make more" onClick={() => setBatches(batches + 0.5)} />
        </span>
      </section>
      {after}
    </div>
  );
}

function fmt(n: number): string {
  const whole = Math.floor(n);
  const half = n - whole >= 0.5;
  if (!half) return String(whole);
  return whole === 0 ? "½" : `${whole}½`;
}

/** Deleting is quiet and last, and asks once. */
function TakeOff({ onConfirm }: { onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  return (
    <div className="pm-delete">
      <DeleteButton onClick={() => (armed ? onConfirm() : setArmed(true))} onBlur={() => setArmed(false)}>
        {armed ? "Tap again to take it off" : "Take it off the week"}
      </DeleteButton>
    </div>
  );
}

/** The one meal picker: search, chips, and recipes as colour blocks. */
export function RecipeList({ chosen, onChoose, columns }: { chosen: string | null; onChoose: (id: string) => void; columns: 1 | 2 }) {
  const { catalog } = useApp();
  const summaries = useSummaries();
  const nutrition = useNutrition();
  const pantry = usePantry();
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("All");
  const coverage = useMemo(() => new Map(suggestRecipes(pantry, catalog).map((s) => [s.recipeId, s.coverage])), [pantry, catalog]);
  const chips = ["All", ...(coverage.size > 0 ? [PANTRY] : []), ...catalog.categories];
  const needle = q.trim().toLowerCase();
  const shown = catalog.recipeList
    .filter((r) => (cat === "All" ? true : cat === PANTRY ? coverage.has(r.id) : r.category === cat))
    .filter(
      (r) =>
        !needle ||
        r.name.toLowerCase().includes(needle) ||
        r.lines.some((l) => l.text.toLowerCase().includes(needle)) ||
        r.lines.some((l) => l.productKey && catalog.products.get(l.productKey)?.name.toLowerCase().includes(needle)),
    )
    .sort((a, b) => (cat === PANTRY ? (coverage.get(b.id) ?? 0) - (coverage.get(a.id) ?? 0) : a.name.localeCompare(b.name)));

  // Neighbours never share a colour, side by side or above, and a drawn plate never sits on its own colour.
  const colours: string[] = [];
  shown.forEach((r, i) => {
    const left = columns === 2 && i % 2 === 1 ? colours[i - 1] : columns === 1 ? colours[i - 1] : undefined;
    const above = colours[i - columns];
    const start = i % ROW_COLOURS.length;
    const order = [...ROW_COLOURS.slice(start), ...ROW_COLOURS.slice(0, start)];
    colours.push(
      order.find((c) => c !== left && c !== above && !clashes(r.id, c)) ?? order.find((c) => c !== left && c !== above) ?? order[0],
    );
  });

  const facts = (r: Recipe) => {
    const share = coverage.get(r.id);
    if (share != null && share >= 0.25) return `${Math.round(share * 100)}% already at home`;
    const n = nutrition.get(r.id);
    const kc = (n?.perServing ?? n?.total)?.kcal;
    const perMake = summaries.get(r.id)?.perMake;
    const cost = perMake == null ? null : r.servings ? `${randTotal(perMake / r.servings)} a serving` : `${randTotal(perMake)} a make`;
    return [kc != null ? kcal(kc) : null, cost].filter(Boolean).join(", ");
  };

  return (
    <div className="pm-list">
      <label className="pm-search">
        <Icon name="search" size={22} />
        <span className="sr-only">Search recipes</span>
        <input type="search" placeholder="What have you got?" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      <div className="pm-chips" role="group" aria-label="Show">
        {chips.map((c) => (
          <Chip key={c} chosen={cat === c} onClick={() => setCat(c)}>
            {c}
          </Chip>
        ))}
      </div>
      {shown.length === 0 ? (
        <Empty title="Nothing matches" colour="sand">
          Try another word, or <button className="text-link" onClick={() => (setQ(""), setCat("All"))}>show every recipe</button>.
        </Empty>
      ) : (
        <ul className={`pm-rows${columns === 2 ? " is-two" : ""}`}>
          {shown.map((r, i) => (
            <li key={r.id}>
              <button
                className={`pm-row${chosen === r.id ? " is-chosen" : ""}`}
                style={{ background: colours[i] }}
                aria-pressed={columns === 2 ? chosen === r.id : undefined}
                onClick={() => onChoose(r.id)}
              >
                <span className="pm-row-dish" aria-hidden="true">
                  <Dish recipe={r} />
                </span>
                <span className="pm-row-text">
                  <span className="pm-row-name">{r.name}</span>
                  <span className="pm-row-facts">{facts(r)}</span>
                </span>
                <span className="pm-row-icon" aria-hidden="true">
                  <Icon name={chosen === r.id ? "check" : "plus"} size={26} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
