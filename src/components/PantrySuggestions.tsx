import { useMemo } from "react";
import type { Open } from "../App";
import { clashes } from "../lib/drawings";
import { suggestRecipes, type Suggestion } from "../lib/kitchen";
import { useApp, usePantry } from "../lib/store";
import { Button, Empty, RoundButton } from "./blocks";
import { Dish } from "./Photo";
import { Modal } from "./ui";

/** How many recipes Cook with what you've got shows. */
const SHOWN = 12;
const COLOURS = ["var(--pink)", "var(--lime)", "var(--sky)", "var(--sand)"];

export function useSuggestions(): Suggestion[] {
  const { catalog } = useApp();
  const pantry = usePantry();
  return useMemo(() => suggestRecipes(pantry, catalog).slice(0, SHOWN), [pantry, catalog]);
}

/** On Week: one block that says how many recipes use what's at home, and opens them. */
export function PantrySuggestions({ open }: { open: Open; week?: string }) {
  const suggestions = useSuggestions();
  // An empty Pantry (or one no recipe uses) shows nothing.
  if (suggestions.length === 0) return null;
  const n = suggestions.length;
  return (
    <section className="cb-block cb-sand cook-teaser" aria-labelledby="cook-teaser-title">
      <h2 className="cb-block-title" id="cook-teaser-title">
        Cook with what you’ve got
      </h2>
      <p>
        {n === SHOWN ? `${n} or more recipes use` : `${n} ${n === 1 ? "recipe uses" : "recipes use"}`} what’s in your pantry.
      </p>
      <Button kind="in-block" onClick={open.cook}>
        See them
      </Button>
    </section>
  );
}

/** One short line: how many of the recipe's products you have at home, e.g. "4 of 6 at home". */
export function atHome(s: Suggestion): string {
  const have = new Set(s.uses.map((u) => u.productKey));
  const all = new Set([...have, ...s.buy]);
  return `${have.size} of ${all.size} at home`;
}

/** Cook with what you've got: recipes that use what's in the Pantry, best match first. */
export function CookPage({ open, onClose }: { open: Open; onClose: () => void }) {
  const suggestions = useSuggestions();
  return (
    <Modal title="Cook with what you’ve got" onClose={onClose} className="pm-page cook-page" labelledBy="cook-title">
      <div className="pm-list-head">
        <RoundButton icon="back" label="Back" onClick={onClose} />
        <h1 className="pm-title" id="cook-title">
          Cook with what you’ve got
        </h1>
        {suggestions.length > 0 && <p className="cook-lede">Best match first.</p>}
      </div>
      {suggestions.length === 0 ? (
        <Empty
          title="Nothing in your pantry yet"
          colour="sky"
          action={
            <Button
              kind="in-block"
              onClick={() => {
                onClose();
                open.goTo("list");
              }}
            >
              Open the shopping list
            </Button>
          }
        >
          Tick things off your shopping list and they go into your pantry. Then this shows what you can cook with them.
        </Empty>
      ) : (
        <CookList open={open} />
      )}
    </Modal>
  );
}

/** The recipes that use what's in the Pantry, each in its own colour block with a + to plan it. */
export function CookList({ open }: { open: Open }) {
  const { catalog } = useApp();
  const suggestions = useSuggestions();
  let prev: string | undefined;
  return (
    <ul className="cook-list">
      {suggestions.map((s, i) => {
        const r = catalog.recipes.get(s.recipeId);
        if (!r) return null;
        const start = i % COLOURS.length;
        const order = [...COLOURS.slice(start), ...COLOURS.slice(0, start)];
        const bg = order.find((c) => c !== prev && !clashes(r.id, c)) ?? order.find((c) => c !== prev)!;
        prev = bg;
        return (
          <li key={r.id} className="cook-item" style={{ background: bg }}>
            <button className="cook-dish" onClick={() => open.recipe(r.id)} aria-label={`See ${r.name}`}>
              <Dish recipe={r} />
            </button>
            <div className="cook-text">
              <h2 className="cook-name">
                <button className="cook-name-btn" onClick={() => open.recipe(r.id)}>
                  {r.name}
                </button>
              </h2>
              <p>{atHome(s)}</p>
            </div>
            <RoundButton icon="plus" label={`Plan ${r.name}`} onClick={() => open.addToPlan(r.id)} />
          </li>
        );
      })}
    </ul>
  );
}
