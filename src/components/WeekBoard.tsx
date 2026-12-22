import { useState, type DragEvent, type ReactNode } from "react";
import { dayName } from "../lib/dates";
import { rand, randTotal } from "../lib/format";
import { useApp, useNutrition, useSummaries } from "../lib/store";
import type { PlanEntry, Slot } from "../types";
import { SLOTS } from "./AddToPlan";
import { kcal } from "./Nutrition";
import { Thumb } from "./Photo";
import { Icon } from "./ui";

/** Drag payloads: a recipe from the list, or a Planned Meal moved to another day or slot. */
const RECIPE = "application/x-recipe-hub-recipe";
const ENTRY = "application/x-recipe-hub-entry";

export type BoardProps = {
  days: string[];
  entries: PlanEntry[];
  today: string;
  isCooked: (id: string) => boolean;
  onToggleCooked: (e: PlanEntry) => void;
  onEdit: (e: PlanEntry) => void;
  onPick: (date: string, slot?: Slot) => void;
  onDropRecipe: (recipeId: string, date: string, slot: Slot) => void;
  onMove: (entryId: string, date: string, slot: Slot) => void;
  perServing: (recipeId: string) => string | null;
  servingKcal: (recipeId: string) => number;
};

const BLOCKS = ["pink", "lime", "sky", "sand", "olive"] as const;

/**
 * The laptop Week: seven day columns, each with a lunch slot over the day's dinner. Recipes drag in
 * from the list beside it; every drop has a button that does the same, for keyboard and touch.
 */
export function WeekBoard(p: BoardProps) {
  const { catalog } = useApp();
  let colour = 0;
  return (
    <ol className="wb-days" aria-label="Days of the week">
      {p.days.map((d) => {
        const dayEntries = p.entries.filter((e) => e.date === d);
        const lunches = dayEntries.filter((e) => e.slot === "lunch");
        const dinners = dayEntries.filter((e) => e.slot === "dinner");
        const others = dayEntries.filter((e) => e.slot === "breakfast" || e.slot === "extras");
        const lead = dinners[0];
        const long = dayName(d, "long");
        const r = lead && catalog.recipes.get(lead.recipeId);
        const tone = lead ? BLOCKS[colour++ % BLOCKS.length] : null;
        return (
          <li key={d} className={`wb-day${d === p.today ? " is-today" : ""}`}>
            <DropZone className={`wb-lunch${lunches.length ? " filled" : ""}`} date={d} slot="lunch" p={p}>
              {lunches.length === 0 ? (
                <button className="wb-lunch-add" onClick={() => p.onPick(d, "lunch")} aria-label={`Add lunch on ${long}`}>
                  Lunch
                </button>
              ) : (
                lunches.map((e) => (
                  <MealLine key={e.id} entry={e} p={p} />
                ))
              )}
            </DropZone>

            <DropZone className={`wb-dinner${tone ? ` cb-${tone}` : " wb-empty"}`} date={d} slot="dinner" p={p}>
              <p className="wb-date">
                {dayName(d)} {Number(d.slice(8))}
                {d === p.today && <span className="wb-tonight">Tonight</span>}
              </p>
              {lead && r ? (
                <>
                  <button
                    className="wb-name"
                    onClick={() => p.onEdit(lead)}
                    draggable
                    onDragStart={(ev) => startEntryDrag(ev, lead.id)}
                  >
                    {r.name}
                  </button>
                  <p className="wb-meta">
                    {kcal(p.servingKcal(r.id))} a serving
                    {p.perServing(r.id) && (
                      <>
                        <br />
                        {p.perServing(r.id)}
                      </>
                    )}
                    {lead.batches !== 1 && (
                      <>
                        <br />
                        Making ×{lead.batches}
                      </>
                    )}
                  </p>
                  <div className="wb-tools">
                    <CookButton cooked={p.isCooked(lead.id)} name={r.name} onToggle={() => p.onToggleCooked(lead)} />
                    <button className="wb-add small" onClick={() => p.onPick(d)} aria-label={`Add another meal on ${long}`}>
                      <Icon name="plus" size={18} />
                    </button>
                  </div>
                  {(dinners.length > 1 || others.length > 0) && (
                    <ul className="wb-more">
                      {[...dinners.slice(1), ...others].map((e) => (
                        <li key={e.id}>
                          <MealLine entry={e} p={p} withSlot />
                        </li>
                      ))}
                    </ul>
                  )}
                  <span className="wb-dish" aria-hidden="true">
                    <Thumb recipe={r} />
                  </span>
                </>
              ) : (
                <>
                  <p className="wb-name wb-ask">What’s for {long}?</p>
                  {others.length > 0 && (
                    <ul className="wb-more">
                      {others.map((e) => (
                        <li key={e.id}>
                          <MealLine entry={e} p={p} withSlot />
                        </li>
                      ))}
                    </ul>
                  )}
                  <button className="wb-add" onClick={() => p.onPick(d, "dinner")} aria-label={`Add dinner on ${long}`}>
                    <Icon name="plus" size={24} />
                  </button>
                </>
              )}
            </DropZone>
          </li>
        );
      })}
    </ol>
  );
}

function startEntryDrag(ev: DragEvent, id: string) {
  ev.dataTransfer.setData(ENTRY, id);
  ev.dataTransfer.effectAllowed = "move";
}

function MealLine({ entry, p, withSlot }: { entry: PlanEntry; p: BoardProps; withSlot?: boolean }) {
  const { catalog } = useApp();
  const r = catalog.recipes.get(entry.recipeId);
  if (!r) return null;
  const cooked = p.isCooked(entry.id);
  return (
    <span className={`wb-line${cooked ? " is-cooked" : ""}`}>
      <CookButton cooked={cooked} name={r.name} onToggle={() => p.onToggleCooked(entry)} small />
      <button className="wb-line-open" onClick={() => p.onEdit(entry)} draggable onDragStart={(ev) => startEntryDrag(ev, entry.id)}>
        {withSlot && <span className="wb-line-slot">{SLOTS.find((s) => s.id === entry.slot)?.label}</span>}
        <span className="wb-line-name">{r.name}</span>
        {entry.batches !== 1 && <span className="wb-line-batches">×{entry.batches}</span>}
      </button>
    </span>
  );
}

function CookButton({ cooked, name, onToggle, small }: { cooked: boolean; name: string; onToggle: () => void; small?: boolean }) {
  const label = `${cooked ? "Un-mark" : "Mark"} ${name} Cooked`;
  return (
    <button className={`wb-cook${small ? " small" : ""}`} aria-pressed={cooked} aria-label={label} title={cooked ? "Cooked" : "Mark Cooked"} onClick={onToggle}>
      <span className="wk-cook-box">
        <Icon name="check" size={14} />
      </span>
    </button>
  );
}

function DropZone({ className, date, slot, p, children }: { className: string; date: string; slot: Slot; p: BoardProps; children: ReactNode }) {
  const [over, setOver] = useState(false);
  const accepts = (ev: DragEvent) => ev.dataTransfer.types.includes(RECIPE) || ev.dataTransfer.types.includes(ENTRY);
  return (
    <div
      className={`${className}${over ? " is-over" : ""}`}
      onDragOver={(ev) => {
        if (!accepts(ev)) return;
        ev.preventDefault();
        ev.dataTransfer.dropEffect = ev.dataTransfer.types.includes(ENTRY) ? "move" : "copy";
        setOver(true);
      }}
      onDragLeave={(ev) => {
        if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(ev) => {
        setOver(false);
        const entryId = ev.dataTransfer.getData(ENTRY);
        const recipeId = ev.dataTransfer.getData(RECIPE);
        if (!entryId && !recipeId) return;
        ev.preventDefault();
        if (entryId) p.onMove(entryId, date, slot);
        else p.onDropRecipe(recipeId, date, slot);
      }}
    >
      {children}
    </div>
  );
}

/**
 * "Your recipes": a searchable list to drag onto a day. Each row is also a button that opens
 * Add to plan, so the week can be filled without dragging.
 */
export function RecipeShelf({ onAdd }: { onAdd: (recipeId: string) => void }) {
  const { catalog } = useApp();
  const summaries = useSummaries();
  const nutrition = useNutrition();
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase();
  const shown = catalog.recipeList
    .filter((r) => !words || r.name.toLowerCase().includes(words) || r.lines.some((l) => l.text.toLowerCase().includes(words)))
    // Dinners first: they're what the columns are for.
    .sort((a, b) => Number(b.category === "Mains") - Number(a.category === "Mains") || a.name.localeCompare(b.name));
  return (
    <aside className="wb-shelf cb-pink" aria-labelledby="wb-shelf-title">
      <h2 id="wb-shelf-title">Your recipes</h2>
      <label className="wb-search">
        <Icon name="search" />
        <input type="search" placeholder="What have you got?" aria-label="Search your recipes" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      <ul className="wb-shelf-list">
        {shown.map((r) => {
          const n = nutrition.get(r.id);
          const perMake = summaries.get(r.id)?.perMake;
          const cost = perMake == null ? null : r.servings ? `${rand(perMake / r.servings)} a serving` : `${randTotal(perMake)} a make`;
          return (
            <li
              key={r.id}
              draggable
              onDragStart={(ev) => {
                ev.dataTransfer.setData(RECIPE, r.id);
                ev.dataTransfer.setData("text/plain", r.name);
                ev.dataTransfer.effectAllowed = "copy";
              }}
            >
              <button className="wb-shelf-item" onClick={() => onAdd(r.id)} aria-label={`Add ${r.name} to the week`}>
                <span className="wb-shelf-dish" aria-hidden="true">
                  <Thumb recipe={r} />
                </span>
                <span className="wb-shelf-text">
                  <span className="wb-shelf-name">{r.name}</span>
                  <span className="wb-shelf-meta">
                    {kcal((n?.perServing ?? n?.total)?.kcal ?? 0)}
                    {cost && `, ${cost}`}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
        {shown.length === 0 && <li className="wb-shelf-none">No recipes match.</li>}
      </ul>
      <p className="wb-shelf-hint">Drag a recipe onto a day, or pick one to choose its day.</p>
    </aside>
  );
}
