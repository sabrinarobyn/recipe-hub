// Meal types for the Plan. The Plan a meal page (PlanMeal.tsx) adds and changes meals.
import type { Slot } from "../types";

export const SLOTS: { id: Slot; label: string }[] = [
  { id: "breakfast", label: "Breakfast" },
  { id: "lunch", label: "Lunch" },
  { id: "dinner", label: "Dinner" },
  { id: "extras", label: "Extras" },
];

export function defaultSlot(category: string): Slot {
  if (category === "Breakfast") return "breakfast";
  if (category === "Lunch & meal prep") return "lunch";
  if (category === "Mains" || category === "Soups") return "dinner";
  return "extras";
}
