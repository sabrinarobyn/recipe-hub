import { useMemo, useState } from "react";
import type { Open } from "../App";
import { basketTotals, compareStores, STORE_NAMES } from "../lib/costing";
import { addDays, dayName, today, weekDays } from "../lib/dates";
import { clashes } from "../lib/drawings";
import { randTotal } from "../lib/format";
import { isCooked, weekNetting } from "../lib/kitchen";
import { emptyList, useApp } from "../lib/store";
import { LAPTOP, useMedia } from "../lib/useMedia";
import type { PlanEntry, Recipe } from "../types";
import { Button, RoundButton, Stars } from "./blocks";
import { Dish } from "./Photo";
import { useReviews } from "./Reviews";

const MEAL_COLOURS = ["var(--pink)", "var(--lime)", "var(--sky)", "var(--sand)"];

/**
 * The meals to rate for a week: the ones marked Cooked, or, if none are, the
 * planned dinners that have passed. One per recipe, since a review is one per
 * person per recipe.
 */
export function mealsToRate(plan: PlanEntry[], monday: string, cooked: (id: string) => boolean, now: string): { entries: PlanEntry[]; cooked: boolean } {
  const end = addDays(monday, 6);
  const week = plan.filter((e) => e.date >= monday && e.date <= end).sort((a, b) => a.date.localeCompare(b.date));
  const done = week.filter((e) => cooked(e.id));
  const list = done.length > 0 ? done : week.filter((e) => e.slot === "dinner" && e.date <= now);
  const seen = new Set<string>();
  return {
    entries: list.filter((e) => (seen.has(e.recipeId) ? false : (seen.add(e.recipeId), true))),
    cooked: done.length > 0,
  };
}

/** Next week's checks: the first day with no dinner, and dinners that repeat this week's. */
export function nextWeekChecks(plan: PlanEntry[], thisMonday: string) {
  const next = addDays(thisMonday, 7);
  const days = weekDays(next);
  const dinners = plan.filter((e) => e.slot === "dinner" && e.date >= next && e.date <= days[6]);
  const thisWeek = plan.filter((e) => e.slot === "dinner" && e.date >= thisMonday && e.date < next);
  const emptyDay = days.find((d) => !dinners.some((e) => e.date === d)) ?? null;
  const repeats = dinners
    .map((e) => ({ entry: e, before: thisWeek.find((x) => x.recipeId === e.recipeId) }))
    .filter((r): r is { entry: PlanEntry; before: PlanEntry } => !!r.before)
    .sort((a, b) => a.entry.date.localeCompare(b.entry.date));
  return { next, days, dinners, emptyDay, repeat: repeats[0] ?? null };
}

/** Weekly review: rate this week's meals, then check next week and go shopping. */
export function WeeklyReview({ open, week, setWeek, onClose }: { open: Open; week: string; setWeek: (w: string) => void; onClose: () => void }) {
  const { data, catalog } = useApp();
  const wide = useMedia(LAPTOP);
  const t = today();
  const { entries, cooked } = mealsToRate(data.plan, week, (id) => isCooked(data.pantry, id), t);
  const meals = entries.map((e) => catalog.recipes.get(e.recipeId)).filter((r): r is Recipe => !!r);
  const checks = nextWeekChecks(
    data.plan.filter((e) => catalog.recipes.has(e.recipeId)),
    week,
  );
  const nextEntries = useMemo(
    () => data.plan.filter((e) => e.date >= checks.next && e.date <= checks.days[6] && catalog.recipes.has(e.recipeId)),
    [data.plan, checks.next, checks.days, catalog],
  );
  const wl = data.lists[checks.next] ?? emptyList();
  const netting = useMemo(() => weekNetting(data.pantry, checks.next, wl), [data.pantry, checks.next, wl]);
  const comparison = useMemo(() => compareStores(nextEntries, catalog, netting), [nextEntries, catalog, netting]);
  const totals = basketTotals(comparison, wl.extras);
  const store = catalog.store ?? "woolworths";
  const other = store === "checkers" ? "woolworths" : "checkers";
  const things = comparison[store].items.filter((i) => !i.coveredByPantry).length + wl.extras.length;

  const goShopping = () => {
    setWeek(checks.next);
    onClose();
    open.goTo("list");
  };
  const editWeek = () => {
    setWeek(checks.next);
    onClose();
  };

  const lede =
    meals.length === 0
      ? null
      : `You ${cooked ? "cooked" : "planned"} ${meals.length} ${meals.length === 1 ? "meal" : "meals"}${cooked ? "" : " that have passed"}.`;

  // Touching blocks never share a colour: the one to the left, and on a laptop's three columns the one above.
  const colours: string[] = [];
  const rows = meals.map((r, i) => {
    const order = [...MEAL_COLOURS.slice(i % 4), ...MEAL_COLOURS.slice(0, i % 4)];
    const left = wide && i % 3 === 0 ? undefined : colours[i - 1];
    const above = wide ? colours[i - 3] : undefined;
    const bg =
      order.find((c) => c !== left && c !== above && !clashes(r.id, c)) ?? order.find((c) => c !== left && c !== above) ?? order[0];
    colours.push(bg);
    return <RateMeal key={r.id} recipe={r} colour={bg} notify={open.notify} />;
  });

  const buttons = (
    <div className="rv-buttons">
      <Button kind="second" onClick={editWeek}>
        Edit week
      </Button>
      <Button kind="main" onClick={goShopping}>
        Go shopping
      </Button>
    </div>
  );

  return (
    <section className="view rv" aria-labelledby="rv-title">
      <div className="rv-head">
        <RoundButton icon="back" label="Back to the week" onClick={onClose} />
        <h1 className="pm-title" id="rv-title">
          How did this week taste?
        </h1>
        {lede && !wide && (
          <p className="rv-lede">
            {lede} <Privacy />
          </p>
        )}
      </div>

      {meals.length === 0 ? (
        <div className="cb-block cb-sky rv-none">
          <h2 className="cb-block-title">Nothing to rate yet</h2>
          <p>Mark meals as cooked on the week, and they’ll show up here for stars.</p>
        </div>
      ) : (
        <ul className="rv-meals">
          {rows}
          {wide && (
            <li className="rv-note">
              {lede} <Privacy />
            </li>
          )}
        </ul>
      )}

      <div className="rv-next-head">
        <h2 className="rv-title-2">Is next week ready?</h2>
        {wide && buttons}
      </div>

      <ol className="rv-days" aria-label="Next week's dinners">
        {checks.days.map((d) => {
          const e = checks.dinners.find((x) => x.date === d);
          const r = e && catalog.recipes.get(e.recipeId);
          return (
            <li key={d} className="rv-day">
              {r ? (
                <button className="rv-day-dish" onClick={() => open.changeMeal(e!.id)} aria-label={`${dayName(d, "long")}: ${r.name}`}>
                  <Dish recipe={r} />
                </button>
              ) : (
                <button
                  className="rv-day-empty"
                  onClick={() => open.addToPlan(null, d, undefined, "dinner")}
                  aria-label={`Add dinner on ${dayName(d, "long")}`}
                >
                  <span aria-hidden="true">+</span>
                </button>
              )}
              <span className="rv-day-name">{wide ? `${dayName(d)} ${Number(d.slice(8))}` : dayName(d)}</span>
              {wide && <span className="rv-day-dinner">{r ? r.name : "Nothing yet"}</span>}
            </li>
          );
        })}
      </ol>

      <div className="rv-checks">
        {nextEntries.length === 0 ? (
          <div className="cb-block cb-sand rv-check rv-check-wide">
            <h3 className="cb-block-title">Nothing planned yet</h3>
            <p>Plan next week, and this shows what it costs at both stores.</p>
            <Button kind="in-block" onClick={editWeek}>
              Plan next week
            </Button>
          </div>
        ) : (
          <div className="cb-block cb-olive rv-check rv-cost">
            <span className="rv-total">{totals[store] == null ? "–" : randTotal(totals[store])}</span>
            <p>
              {totals[store] == null
                ? `Some prices at ${STORE_NAMES[store]} are missing, so there's no total yet.`
                : `for ${things} ${things === 1 ? "thing" : "things"} at ${STORE_NAMES[store]}.`}
              <br />
              {totals[other] == null ? `Some prices at ${STORE_NAMES[other]} are missing.` : `${randTotal(totals[other])} at ${STORE_NAMES[other]}.`}
            </p>
            <Button kind="in-block" onClick={() => (onClose(), open.goTo("prices"))}>
              Compare stores
            </Button>
          </div>
        )}
        {checks.emptyDay && nextEntries.length > 0 && (
          <div className="cb-block cb-sand rv-check">
            <h3 className="cb-block-title">{dayName(checks.emptyDay, "long")}</h3>
            <p>has no dinner yet</p>
            <Button kind="in-block" onClick={() => open.addToPlan(null, checks.emptyDay!, undefined, "dinner")}>
              Add one
            </Button>
          </div>
        )}
        {checks.repeat && (
          <div className="cb-block cb-sky rv-check">
            <h3 className="cb-block-title">{catalog.recipes.get(checks.repeat.entry.recipeId)?.name} again?</h3>
            <p>You had it on {dayName(checks.repeat.before.date, "long")} too</p>
            <Button
              kind="in-block"
              onClick={() => open.addToPlan(null, checks.repeat!.entry.date, undefined, "dinner", checks.repeat!.entry.id)}
            >
              Swap
            </Button>
          </div>
        )}
        {nextEntries.length > 0 && !checks.emptyDay && !checks.repeat && (
          <div className="cb-block cb-lime rv-check">
            <h3 className="cb-block-title">Every night has a dinner</h3>
            <p>And nothing repeats from this week.</p>
          </div>
        )}
      </div>

      {!wide && <div className="rv-foot">{buttons}</div>}
    </section>
  );
}

function Privacy() {
  const { enabled } = useReviews();
  return enabled ? <>Everyone in Recipe Hub can see your stars and comments.</> : null;
}

/** One meal to rate. Stars and the comment save to the person's one review of the recipe. */
function RateMeal({ recipe, colour, notify }: { recipe: Recipe; colour: string; notify: (m: string) => void }) {
  const { enabled, reviews, me, save } = useReviews();
  const mine = me ? reviews.find((r) => r.recipeId === recipe.id && r.userId === me.userId) : undefined;
  // Reviews load after the page opens, so the box follows the saved comment until the person types.
  const [draft, setDraft] = useState<string | null>(null);
  const comment = draft ?? mine?.comment ?? "";
  const [saving, setSaving] = useState(false);
  const canRate = enabled && me?.role != null;
  const write = async (stars: number, text: string) => {
    setSaving(true);
    try {
      await save({ recipeId: recipe.id, stars, comment: text.trim() || null });
      setDraft(null);
    } catch {
      notify(`Couldn't save your review of ${recipe.name}. Try again.`);
    } finally {
      setSaving(false);
    }
  };
  return (
    <li className="rv-meal" style={{ background: colour }}>
      <div className="rv-meal-top">
        <span className="rv-meal-dish" aria-hidden="true">
          <Dish recipe={recipe} />
        </span>
        <div className="rv-meal-text">
          <h3 className="rv-meal-name">{recipe.name}</h3>
          {canRate ? (
            <Stars
              label={`Your stars for ${recipe.name}`}
              value={mine?.stars ?? null}
              onChange={(n) => {
                // A review needs stars; tapping the chosen star again leaves it as it is.
                if (n != null) write(n, comment);
              }}
            />
          ) : (
            <p className="rv-meal-off">{enabled ? "Only people on the invite list can rate." : "Sign in to rate it."}</p>
          )}
        </div>
      </div>
      {canRate && (
        <label className="rv-comment">
          <span className="sr-only">Anything to change next time? ({recipe.name})</span>
          <input
            type="text"
            placeholder={mine ? "Anything to change next time?" : "Add stars first, then a note"}
            value={comment}
            disabled={!mine || saving}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => mine && comment.trim() !== (mine.comment ?? "") && write(mine.stars, comment)}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          />
        </label>
      )}
    </li>
  );
}
