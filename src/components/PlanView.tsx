import { useMemo, useState } from "react";
import type { Open } from "../App";
import { buildShoppingList, shoppingEstimate, STORE_NAMES } from "../lib/costing";
import { addDays, dayMonth, dayName, today, weekDays, weekLabel, weekStart } from "../lib/dates";
import { rand, uid } from "../lib/format";
import { cookMeal, isCooked, uncookMeal, weekNetting } from "../lib/kitchen";
import { useApp, useNutrition, useSummaries } from "../lib/store";
import { addMacros, ZERO } from "../lib/nutrition";
import { kcal, MacroLine } from "./Nutrition";
import type { PlanEntry, Slot } from "../types";
import { LAPTOP, useMedia } from "../lib/useMedia";
import { RecipeShelf, WeekBoard } from "./WeekBoard";
import { defaultSlot, SLOTS } from "./AddToPlan";
import { BatchStepper, ConfirmButton, Icon, Modal } from "./ui";
import { Thumb } from "./Photo";
import { clashes } from "../lib/drawings";
import { PantrySuggestions } from "./PantrySuggestions";

export function WeekSwitch({ week, setWeek }: { week: string; setWeek: (w: string) => void }) {
  const current = weekStart(today());
  return (
    <div className="week-switch">
      <button className="icon-btn" onClick={() => setWeek(addDays(week, -7))} aria-label="Previous week">
        <Icon name="chevronLeft" />
      </button>
      <span className="week-label">
        {week === current ? "This week" : week === addDays(current, 7) ? "Next week" : week === addDays(current, -7) ? "Last week" : "Week of"}
        <strong>{weekLabel(week)}</strong>
      </span>
      <button className="icon-btn" onClick={() => setWeek(addDays(week, 7))} aria-label="Next week">
        <Icon name="chevronRight" />
      </button>
      {week !== current && (
        <button className="btn btn-quiet btn-small" onClick={() => setWeek(current)}>
          Today
        </button>
      )}
    </div>
  );
}

export function PlanView({ open, week, setWeek }: { open: Open; week: string; setWeek: (w: string) => void }) {
  const { data, catalog, actions } = useApp();
  const summaries = useSummaries();
  const nutrition = useNutrition();
  /** One serving of each planned meal: what one person eats. */
  const serving = (recipeId: string) => {
    const n = nutrition.get(recipeId);
    return n ? (n.perServing ?? n.total) : ZERO;
  };
  const [picking, setPicking] = useState<{ date: string; slot?: Slot } | null>(null);
  const wide = useMedia(LAPTOP);
  const [editing, setEditing] = useState<PlanEntry | null>(null);
  const days = weekDays(week);
  const end = days[6];
  const t = today();

  const entries = useMemo(
    () => data.plan.filter((e) => e.date >= week && e.date <= end && catalog.recipes.has(e.recipeId)),
    [data.plan, week, end, catalog],
  );
  // Costs only what's still to buy, netted against the Pantry the same way as the Shopping List.
  const netting = useMemo(() => weekNetting(data.pantry, week, data.lists[week]), [data.pantry, week, data.lists]);
  const list = useMemo(() => buildShoppingList(entries, catalog, netting), [entries, catalog, netting]);
  // The value and nutrition of the whole Plan still include meals already made.
  const mealValue = (meals: PlanEntry[]) => {
    let value = 0;
    for (const meal of meals) {
      const cost = summaries.get(meal.recipeId)?.perMake;
      if (cost == null) return null;
      value += cost * meal.batches;
    }
    return value;
  };
  const weekValue = mealValue(entries);
  const weekTotal = entries.reduce((acc, e) => addMacros(acc, serving(e.recipeId)), ZERO);
  const plannedDays = new Set(entries.map((e) => e.date)).size;
  const lastWeek = useMemo(() => {
    const from = addDays(week, -7);
    return data.plan.filter((e) => e.date >= from && e.date < week && catalog.recipes.has(e.recipeId));
  }, [data.plan, week, catalog]);

  const copyLastWeek = () => {
    actions.setPlan([...data.plan, ...lastWeek.map((e) => ({ ...e, id: uid(), date: addDays(e.date, 7) }))]);
    open.notify(`Copied ${lastWeek.length} meals from last week`);
  };
  const toggleCooked = (e: PlanEntry) => {
    const name = catalog.recipes.get(e.recipeId)?.name ?? "Meal";
    if (isCooked(data.pantry, e.id)) {
      actions.updatePantry((h) => uncookMeal(h, e.id));
      open.notify(`Unmarked ${name} as Cooked`);
    } else {
      actions.updatePantry((h) => cookMeal(h, e, catalog, today()));
      open.notify(`Marked ${name} as Cooked`);
    }
  };
  const clearWeek = () => {
    actions.removePlanEntries(data.plan.filter((e) => e.date >= week && e.date <= end).map((e) => e.id));
    open.notify("Cleared this week");
  };

  const blocks = ["var(--lime)", "var(--sky)", "var(--sand)", "var(--pink)"];
  const isThisWeek = days.includes(t);
  const rest = isThisWeek ? days.filter((d) => d !== t) : days;

  const mealRows = (dayEntries: PlanEntry[], lead: PlanEntry | undefined) =>
    dayEntries
      .filter((e) => e !== lead)
      .map((e) => {
        const r = catalog.recipes.get(e.recipeId)!;
        const cooked = isCooked(data.pantry, e.id);
        return (
          <li key={e.id} className={`wk-meal${cooked ? " is-cooked" : ""}`}>
            <CookToggle cooked={cooked} name={r.name} onToggle={() => toggleCooked(e)} />
            <button className="wk-meal-open" onClick={() => setEditing(e)}>
              <span className="wk-meal-slot">{SLOTS.find((x) => x.id === e.slot)?.label}</span>
              <span className="wk-meal-name">{r.name}</span>
              {e.batches !== 1 && <span className="wk-batches">×{e.batches}</span>}
            </button>
          </li>
        );
      });

  const leadOf = (dayEntries: PlanEntry[]) => dayEntries.find((e) => e.slot === "dinner") ?? dayEntries[0];
  const perServing = (recipeId: string) => {
    const r = catalog.recipes.get(recipeId);
    const perMake = summaries.get(recipeId)?.perMake;
    if (perMake == null) return null;
    return r?.servings ? `${rand(perMake / r.servings)} a serving` : `${rand(perMake)} a make`;
  };
  const dayMacros = (dayEntries: PlanEntry[]) =>
    dayEntries.length > 0 && (
      <div className="wk-macros">
        <span>Per person</span>
        <MacroLine m={dayEntries.reduce((acc, e) => addMacros(acc, serving(e.recipeId)), ZERO)} />
      </div>
    );

  let colour = 0;
  const head = (
      <div className="wk-head">
        <h1>{weekTitle(week)}</h1>
        <WeekSwitch week={week} setWeek={setWeek} />
        <div className="wk-actions">
          {entries.length === 0 && lastWeek.length > 0 && (
            <button className="btn" onClick={copyLastWeek}>
              <Icon name="copy" /> Copy last week ({lastWeek.length})
            </button>
          )}
          {entries.length > 0 && <ConfirmButton onConfirm={clearWeek}>Clear week</ConfirmButton>}
        </div>
      </div>
  );
  const emptyNote = entries.length === 0 && (
    <p className="wk-note">
      Nothing planned for {weekLabel(week)} yet. {wide ? "Drag a recipe onto a day, or use" : "Tap"} <strong>+</strong>{" "}
      {wide ? "on a day." : <>on a day, or pick from{" "}
      <button className="text-link" onClick={() => open.goTo("recipes")}>
        Recipes
      </button>
      .</>}
    </p>
  );
  const estimate = shoppingEstimate(list);
  const dinners = entries.filter((e) => e.slot === "dinner").length;
  const otherMeals = entries.length - dinners;

  return (
    <section className={`view wk${wide ? " wk-wide" : ""}`}>
      {wide ? (
        <div className="wk-layout">
          <div className="wk-board">
            {head}
            <WeekBoard
              days={days}
              entries={entries}
              today={t}
              isCooked={(id) => isCooked(data.pantry, id)}
              onToggleCooked={toggleCooked}
              onEdit={setEditing}
              onPick={(date, slot) => setPicking({ date, slot })}
              onDropRecipe={(recipeId, date, slot) => {
                const r = catalog.recipes.get(recipeId);
                if (!r) return;
                actions.addToPlan({ id: uid(), date, slot, recipeId, batches: 1 });
                open.notify(`Added ${r.name} to ${dayName(date, "long")}`);
              }}
              onMove={(entryId, date, slot) => {
                const e = data.plan.find((x) => x.id === entryId);
                if (!e || (e.date === date && e.slot === slot)) return;
                actions.updatePlanEntry(entryId, { date, slot });
                open.notify(`Moved ${catalog.recipes.get(e.recipeId)?.name ?? "meal"} to ${dayName(date, "long")}`);
              }}
              perServing={perServing}
              servingKcal={(id) => serving(id).kcal}
            />
            {emptyNote}
            <div className="wk-total cb-lime">
              <span className="wk-total-value">{rand(estimate)}</span>
              <p className="wk-total-text">
                {list.items.length} {list.items.length === 1 ? "item" : "items"} at {STORE_NAMES[catalog.store ?? "woolworths"]} for{" "}
                {dinners} {dinners === 1 ? "dinner" : "dinners"}
                {otherMeals > 0 && `, and ${otherMeals} other ${otherMeals === 1 ? "meal" : "meals"}`}
                <span className="wk-total-sub">
                  Value of what you use {rand(weekValue)}
                  {plannedDays > 0 && ` · ${kcal(weekTotal.kcal / plannedDays)} per person, average day`}
                </span>
              </p>
              <button className="btn btn-primary wk-total-button" onClick={() => open.goTo("list")} disabled={entries.length === 0}>
                Build shopping list
              </button>
            </div>
          </div>
          <RecipeShelf onAdd={(id) => open.addToPlan(id)} />
        </div>
      ) : (
        <>
      {head}
      <ol className="wk-stack">
        {isThisWeek &&
          (() => {
            const dayEntries = entries.filter((e) => e.date === t);
            const lead = leadOf(dayEntries);
            if (!lead)
              return (
                <li className="wk-card wk-hero wk-empty">
                  <p className="wk-eyebrow">{longDay(t)}, tonight</p>
                  <div className="wk-empty-row">
                    <h2 className="wk-hero-name">What’s for tonight?</h2>
                    <AddButton label={`Add a meal to ${dayName(t, "long")}`} onClick={() => setPicking({ date: t })} />
                  </div>
                </li>
              );
            const r = catalog.recipes.get(lead.recipeId)!;
            const cooked = isCooked(data.pantry, lead.id);
            return (
              <li className="wk-card wk-hero" style={{ background: "var(--pink)" }}>
                <p className="wk-eyebrow">
                  {longDay(t)}, tonight{lead.slot !== "dinner" ? ` · ${SLOTS.find((x) => x.id === lead.slot)?.label}` : ""}
                </p>
                <button className="wk-hero-open" onClick={() => setEditing(lead)}>
                  <h2 className="wk-hero-name">{r.name}</h2>
                </button>
                <p className="wk-hero-meta">
                  <span>{kcal(serving(r.id).kcal)} a serving</span>
                  {perServing(r.id) && <span>{perServing(r.id)}</span>}
                  {lead.batches !== 1 && <span>Making ×{lead.batches}</span>}
                </p>
                <div className="wk-hero-tools">
                  <CookToggle cooked={cooked} name={r.name} onToggle={() => toggleCooked(lead)} withLabel />
                  <AddButton label={`Add a meal to ${dayName(t, "long")}`} onClick={() => setPicking({ date: t })} small />
                </div>
                {dayEntries.length > 1 && <ul className="wk-meals">{mealRows(dayEntries, lead)}</ul>}
                {dayMacros(dayEntries)}
                <span className={`wk-hero-dish${clashes(r.id, "var(--pink)") ? " has-ring" : ""}`} aria-hidden="true">
                  <Thumb recipe={r} />
                </span>
              </li>
            );
          })()}
        {rest.map((d) => {
          const dayEntries = entries.filter((e) => e.date === d);
          const lead = leadOf(dayEntries);
          const dayLabel = (
            <span className="wk-day">
              <span>{dayName(d)}</span>
              <span>{Number(d.slice(8))}</span>
            </span>
          );
          if (!lead)
            return (
              <li key={d} className="wk-card wk-empty">
                <div className="wk-row">
                  {dayLabel}
                  <span className="wk-name">What’s for {dayName(d, "long")}?</span>
                  <AddButton label={`Add a meal to ${dayName(d, "long")}`} onClick={() => setPicking({ date: d })} />
                </div>
              </li>
            );
          const r = catalog.recipes.get(lead.recipeId)!;
          const cooked = isCooked(data.pantry, lead.id);
          const bg = blocks[colour++ % blocks.length];
          return (
            <li key={d} className={`wk-card${d === t ? " is-today" : ""}`} style={{ background: bg }}>
              <div className="wk-row">
                {dayLabel}
                <button className="wk-open" onClick={() => setEditing(lead)}>
                  <span className="wk-name">{r.name}</span>
                  <span className="wk-sub">
                    {lead.slot !== "dinner" && `${SLOTS.find((x) => x.id === lead.slot)?.label} · `}
                    {cooked ? "Cooked · " : ""}
                    {kcal(serving(r.id).kcal)} a serving
                    {lead.batches !== 1 ? ` · ×${lead.batches}` : ""}
                  </span>
                </button>
                <span className={`wk-thumb${clashes(r.id, bg) ? " has-ring" : ""}`} aria-hidden="true">
                  <Thumb recipe={r} />
                </span>
              </div>
              {dayEntries.length > 1 && <ul className="wk-meals">{mealRows(dayEntries, lead)}</ul>}
              <div className="wk-tools">
                <CookToggle cooked={cooked} name={r.name} onToggle={() => toggleCooked(lead)} />
                {dayMacros(dayEntries)}
                <AddButton label={`Add a meal to ${dayName(d, "long")}`} onClick={() => setPicking({ date: d })} small />
              </div>
            </li>
          );
        })}
      </ol>

      {emptyNote}

      <div className="wk-summary">
        <div>
          <span className="wk-summary-label">Meals planned</span>
          <span className="wk-summary-value">{entries.length}</span>
        </div>
        <div>
          <span className="wk-summary-label">Shopping estimate · {STORE_NAMES[catalog.store ?? "woolworths"]}</span>
          <span className="wk-summary-value">{rand(estimate)}</span>
        </div>
        <div>
          <span className="wk-summary-label">Value of what you use</span>
          <span className="wk-summary-value">{rand(weekValue)}</span>
        </div>
        {plannedDays > 0 && (
          <div>
            <span className="wk-summary-label">Per person, average day</span>
            <span className="wk-summary-value">{kcal(weekTotal.kcal / plannedDays)}</span>
          </div>
        )}
        <button className="wk-summary-button" onClick={() => open.goTo("list")} disabled={entries.length === 0}>
          <Icon name="cart" /> Shopping list
        </button>
      </div>
        </>
      )}

      <PantrySuggestions open={open} week={week} />

      {picking && (
        <RecipePicker
          title={`Add ${picking.slot === "lunch" ? "lunch" : "a meal"} to ${dayName(picking.date, "long")} ${dayMonth(picking.date)}`}
          onClose={() => setPicking(null)}
          onPick={(id) => {
            const r = catalog.recipes.get(id)!;
            actions.addToPlan({ id: uid(), date: picking.date, slot: picking.slot ?? defaultSlot(r.category), recipeId: id, batches: 1 });
            open.notify(`Added ${r.name}`);
            setPicking(null);
          }}
        />
      )}
      {editing && (
        <EntryEditor
          entry={editing}
          onClose={() => setEditing(null)}
          onView={() => {
            setEditing(null);
            open.recipe(editing.recipeId);
          }}
        />
      )}
    </section>
  );
}

/** "14 to 20 December", or "29 December to 4 January" across a month. */
function weekTitle(monday: string): string {
  const end = addDays(monday, 6);
  const month = (s: string) => parseDate(s).toLocaleDateString("en-ZA", { month: "long" });
  const day = (s: string) => Number(s.slice(8));
  return month(monday) === month(end)
    ? `${day(monday)} to ${day(end)} ${month(end)}`
    : `${day(monday)} ${month(monday)} to ${day(end)} ${month(end)}`;
}

function parseDate(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** "Monday 14" */
function longDay(d: string): string {
  return `${dayName(d, "long")} ${Number(d.slice(8))}`;
}

function CookToggle({ cooked, name, onToggle, withLabel }: { cooked: boolean; name: string; onToggle: () => void; withLabel?: boolean }) {
  return (
    <button
      className={`wk-cook${withLabel ? " with-label" : ""}`}
      aria-pressed={cooked}
      aria-label={withLabel ? undefined : `${cooked ? "Un-mark" : "Mark"} ${name} Cooked`}
      title={cooked ? "Cooked: tap to un-mark" : "Mark Cooked"}
      onClick={onToggle}
    >
      <span className="wk-cook-box">
        <Icon name="check" size={14} />
      </span>
      {withLabel && <span>{cooked ? "Cooked" : "Mark cooked"}</span>}
    </button>
  );
}

function AddButton({ label, onClick, small }: { label: string; onClick: () => void; small?: boolean }) {
  return (
    <button className={`wk-add${small ? " small" : ""}`} onClick={onClick} aria-label={label} title={label}>
      <Icon name="plus" size={small ? 18 : 22} />
    </button>
  );
}

export function RecipePicker({ title, onClose, onPick }: { title: string; onClose: () => void; onPick: (id: string) => void }) {
  const { catalog } = useApp();
  const summaries = useSummaries();
  const nutrition = useNutrition();
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("All");
  const shown = catalog.recipeList
    .filter((r) => (cat === "All" || r.category === cat) && r.name.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));
  return (
    <Modal title={title} onClose={onClose}>
      <label className="search">
        <Icon name="search" />
        <input id="picker-search" type="search" placeholder="Search recipes" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      </label>
      <div className="chips chips-tight">
        {["All", ...catalog.categories].map((c) => (
          <button key={c} className={`chip${cat === c ? " active" : ""}`} onClick={() => setCat(c)}>
            {c}
          </button>
        ))}
      </div>
      <ul className="pick-list">
        {shown.map((r) => (
          <li key={r.id}>
            <button onClick={() => onPick(r.id)}>
              <Thumb recipe={r} />
              <span className="pick-text">
                <span className="pick-name">{r.name}</span>
                <span className="pick-cat">
                  {r.category} · {kcal((nutrition.get(r.id)?.perServing ?? nutrition.get(r.id)?.total)?.kcal ?? 0)} per serving
                </span>
              </span>
              <span className="num">{rand(summaries.get(r.id)?.perMake)}</span>
            </button>
          </li>
        ))}
        {shown.length === 0 && <li className="muted pad">No recipes match.</li>}
      </ul>
    </Modal>
  );
}

function EntryEditor({ entry, onClose, onView }: { entry: PlanEntry; onClose: () => void; onView: () => void }) {
  const { catalog, actions, data } = useApp();
  const live = data.plan.find((e) => e.id === entry.id) ?? entry;
  const recipe = catalog.recipes.get(live.recipeId);
  const monday = weekStart(live.date);
  if (!recipe) return null;
  const patch = (p: Partial<PlanEntry>) => actions.updatePlanEntry(live.id, p);
  return (
    <Modal
      title={recipe.name}
      onClose={onClose}
      footer={
        <>
          <div className="foot-left">
            <button
              className="btn btn-danger-quiet"
              onClick={() => {
                actions.removePlanEntries([live.id]);
                onClose();
              }}
            >
              <Icon name="trash" /> Remove from plan
            </button>
          </div>
          <button className="btn" onClick={onView}>
            View recipe
          </button>
          <button className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="field">
        <span className="field-label">Day</span>
        <div className="day-pick" role="group" aria-label="Day">
          {weekDays(monday).map((d) => (
            <button key={d} className={`day-btn${d === live.date ? " active" : ""}`} onClick={() => patch({ date: d })}>
              <span>{dayName(d)}</span>
              <span className="day-num">{Number(d.slice(8))}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <span className="field-label">Meal</span>
        <div className="seg" role="group" aria-label="Meal">
          {SLOTS.map((s) => (
            <button key={s.id} className={live.slot === s.id ? "active" : ""} onClick={() => patch({ slot: s.id })}>
              {s.label}
            </button>
          ))}
        </div>
      </div>
      <div className="field field-row">
        <span className="field-label">Batches</span>
        <BatchStepper
          value={live.batches}
          onChange={(batches) => {
            patch({ batches });
            // A Cooked meal used what its new scale uses.
            if (isCooked(data.pantry, live.id)) actions.updatePantry((h) => cookMeal(h, { ...live, batches }, catalog, today()));
          }}
        />
      </div>
    </Modal>
  );
}
