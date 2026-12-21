/**
 * Drawings of the built-in recipes, keyed by recipe id: public/drawings/<id>.svg.
 * They load as separate files, never built into the JavaScript (about 1.5 MB together).
 * The single-file Claude artifact build has no separate files, so there every
 * recipe without a photo shows its first letter instead.
 */
import plates from "../data/plate-colours.json";

export type Plate = "navy" | "sky" | "wood" | "pink";

const plateColours = plates as Record<string, Plate>;
const separateFiles = import.meta.env.MODE !== "single";

export function drawingFor(recipeId: string): string | undefined {
  if (!separateFiles || !(recipeId in plateColours)) return undefined;
  return `${import.meta.env.BASE_URL}drawings/${recipeId}.svg`;
}

/** Colour of the plate in a recipe's drawing, so it isn't put on a block of the same colour. */
export function plateFor(recipeId: string): Plate | undefined {
  return drawingFor(recipeId) ? plateColours[recipeId] : undefined;
}

/** CSS colour of the block a plate would get lost on. Wood gets lost on sand. */
const CLASHES: Record<Plate, string> = { navy: "var(--navy)", sky: "var(--sky)", wood: "var(--sand)", pink: "var(--pink)" };

/**
 * The first of `colours` (CSS values such as "var(--lime)") that doesn't clash with
 * the recipe's plate and isn't `avoid` (the neighbouring block's colour).
 */
export function blockFor(recipeId: string, colours: string[], avoid?: string): string {
  const plate = plateFor(recipeId);
  return colours.find((c) => c !== avoid && (!plate || CLASHES[plate] !== c)) ?? colours[0];
}

/** True when the recipe's drawn plate would get lost on a block of this colour (a CSS value such as "var(--sky)"). */
export function clashes(recipeId: string, blockColour: string): boolean {
  const plate = plateFor(recipeId);
  return !!plate && CLASHES[plate] === blockColour;
}

/** Ingredients with a general drawing: public/drawings/ingredient-<name>.svg. */
const INGREDIENTS: [RegExp, string][] = [
  [/\bbasil\b/, "basil"],
  [/\bbutternut/, "butternut"],
  [/\bcarrots?\b/, "carrot"],
  [/\bchicken\b/, "chicken"],
  [/\bchickpeas?\b/, "chickpeas"],
  [/\bcoconut\b/, "coconut"],
  [/\bgarlic\b/, "garlic"],
  [/\blemons?\b/, "lemon"],
  [/\bmushrooms?\b/, "mushroom"],
  [/\bonions?\b/, "onion"],
  [/\bparmesan\b|\bparmigiano\b/, "parmesan"],
  [/\bpotato(es)?\b/, "potato"],
  [/\brice\b/, "rice"],
  [/\bspaghetti\b/, "spaghetti"],
  [/\bspinach\b/, "spinach"],
  [/\btomato(es)?\b/, "tomato"],
  [/\byogh?urt\b/, "yoghurt"],
];
/** Made from the ingredient but not it: these keep their first letter. */
const NOT_THE_THING = /\b(vinegar|stock|sauce|paste|powder|flour|puree|purée|ketchup|cube|cubes|seasoning|spice|noodles|crackers?|chips|cakes?)\b/;

/** A drawing for a product by its name ("Baby Spinach" gets the spinach), or undefined to show its first letter. */
export function ingredientDrawingFor(name: string): string | undefined {
  if (!separateFiles) return undefined;
  const n = name.toLowerCase();
  if (NOT_THE_THING.test(n)) return undefined;
  const hit = INGREDIENTS.find(([re]) => re.test(n));
  return hit ? `${import.meta.env.BASE_URL}drawings/ingredient-${hit[1]}.svg` : undefined;
}
