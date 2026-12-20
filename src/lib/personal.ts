import type { WeekList } from "../types";
import { emptyUserData, normalize, pickPersonal, stableStringify, type Personal, type RemoteStore } from "./storage";

// Apply only edits made on this device, retaining other devices’ additions.
function mergeItems<T>(
  before: T[], local: T[], remote: T[], key: (item: T) => string,
  combine?: (base: T, edit: T, latest: T) => T,
): T[] {
  const original = new Map(before.map((item) => [key(item), item]));
  const current = new Map(remote.map((item) => [key(item), item]));
  for (const item of local) {
    const id = key(item);
    const base = original.get(id);
    const latest = current.get(id);
    if (base !== undefined && combine) {
      if (latest !== undefined) current.set(id, combine(base, item, latest));
    } else if (stableStringify(base) !== stableStringify(item)) current.set(id, item);
    original.delete(id);
  }
  for (const id of original.keys()) current.delete(id);
  return [...current.values()];
}

// Pantry actions remove events and append new ones. A re-cooked meal reuses
// its IDs, but its deductions must follow any intervening corrections.
function mergeHistory(before: Personal["pantry"], localData: Personal, remoteData: Personal, plan: Personal["plan"]) {
  const local = localData.pantry;
  const remote = remoteData.pantry;
  const removed = new Set(before.map((event) => event.id));
  let kept = 0;
  for (const event of before) {
    if (event.id === local[kept]?.id && stableStringify(event) === stableStringify(local[kept])) {
      removed.delete(event.id);
      kept++;
    }
  }
  // A second tick for the same purchase is already represented. Moving
  // it to the end would apply it again after any intervening Correction.
  const purchased = new Set(remote.filter((event) => event.kind === "got").map(byId));
  const appended = local.slice(kept).filter((event) =>
    event.kind !== "got" || !purchased.has(event.id) || removed.has(event.id));
  for (const event of appended) removed.add(event.id);

  // Scale from the Plan that produced each deduction. Preserve the event's
  // original position relative to Corrections and its historical Recipe amounts.
  const batches = new Map(plan.map((meal) => [meal.id, meal.batches]));
  function rescale(events: Personal["pantry"], source: Personal) {
    const original = new Map(source.plan.map((meal) => [meal.id, meal.batches]));
    return events.map((event) => {
      if (event.kind !== "cooked" || !("amount" in event)) return event;
      const from = original.get(event.meal);
      const to = batches.get(event.meal);
      return from && to && from !== to ? { ...event, amount: event.amount * (to / from) } : event;
    });
  }
  const retained = remote.filter((event) => !removed.has(event.id));
  return [...rescale(retained, remoteData), ...rescale(appended, localData)];
}

const byId = (item: { id: string }) => item.id;
const byKey = (key: string) => key;
const emptyWeek: WeekList = { got: [], extras: [] };

/** Import rejects orphan Cooked events. Merging drops them after a meal is removed. */
export function belongsToPlan(plan: Personal["plan"]) {
  const meals = new Set(plan.map(byId));
  return (event: Personal["pantry"][number]) => event.kind !== "cooked" || meals.has(event.meal);
}

export function mergePersonal(before: Personal, local: Personal, remote: Personal): Personal {
  const settings = { ...remote.settings };
  if (local.settings.store !== before.settings.store) settings.store = local.settings.store;
  if (local.settings.priceBasis !== before.settings.priceBasis) settings.priceBasis = local.settings.priceBasis;
  const lists = { ...remote.lists };
  for (const week of new Set([...Object.keys(before.lists), ...Object.keys(local.lists)])) {
    const old = before.lists[week] ?? emptyWeek;
    // An omitted week removes only the items the restoring device knew.
    const next = local.lists[week] ?? emptyWeek;
    if (!local.lists[week] || stableStringify(old) !== stableStringify(next)) {
      const latest = lists[week] ?? emptyWeek;
      const merged = {
        got: mergeItems(old.got, next.got, latest.got, byKey),
        buyAnyway: mergeItems(old.buyAnyway ?? [], next.buyAnyway ?? [], latest.buyAnyway ?? [], byKey),
        extras: mergeItems(old.extras, next.extras, latest.extras, byId),
      };
      if (local.lists[week] || merged.got.length || merged.buyAnyway.length || merged.extras.length) lists[week] = merged;
      else delete lists[week];
    }
  }
  // Day, slot and batch edits can happen independently on different devices.
  const plan = mergeItems(before.plan, local.plan, remote.plan, byId, (base, edit, latest) => ({
    ...latest,
    date: edit.date === base.date ? latest.date : edit.date,
    slot: edit.slot === base.slot ? latest.slot : edit.slot,
    recipeId: edit.recipeId === base.recipeId ? latest.recipeId : edit.recipeId,
    batches: edit.batches === base.batches ? latest.batches : edit.batches,
  }));
  const pantry = mergeHistory(before.pantry, local, remote, plan).filter(belongsToPlan(plan));
  return { v: 1, settings, lists, plan, pantry };
}

export function withoutRemovedMeals(data: Personal, removed: ReadonlySet<string>): Personal {
  if (!removed.size) return data;
  const plan = data.plan.filter((meal) => !removed.has(meal.id));
  return { ...data, plan, pantry: data.pantry.filter(belongsToPlan(plan)) };
}

type Snapshot = { body: unknown; version: string };

/** One queue per device. A failed conditional write retries against the latest account data. */
export function personalStore(
  read: () => Promise<Snapshot | null>,
  write: (body: Personal, version: string | null, mode: "merge" | "replace", removed: readonly string[]) => Promise<boolean>,
): Pick<RemoteStore, "loadPersonal" | "savePersonal"> {
  let baseline: Personal | null = null;
  let queue = Promise.resolve();

  async function load() {
    const row = await read();
    if (!row) return null;
    const data = normalize({ v: 1, ...(row.body as object) });
    if (!data) throw new Error("Invalid personal data");
    return { value: pickPersonal(data), version: row.version };
  }

  return {
    async loadPersonal() {
      await queue;
      baseline = (await load())?.value ?? null;
      return baseline;
    },
    savePersonal(local, mode = "merge", removed = []) {
      const save = queue.then(async () => {
        if (mode === "replace") {
          // A restore is explicit, even when this device already matches the
          // file. Never silently overwrite a concurrent change on retry.
          const latest = await read();
          if (!await write(local, latest?.version ?? null, mode, [])) throw new Error("Account changed during restore");
          baseline = local;
          return;
        }
        if (!removed.length && baseline && stableStringify(baseline) === stableStringify(local)) return;
        const before = baseline ?? pickPersonal(emptyUserData());
        for (let attempt = 0; attempt < 5; attempt++) {
          const latest = await load();
          const merged = latest ? mergePersonal(before, local, latest.value) : local;
          if (await write(withoutRemovedMeals(merged, new Set(removed)), latest?.version ?? null, mode, removed)) {
            // Only local edits can be compared with the next local snapshot.
            // Unseen remote additions must never look like local deletions.
            baseline = local;
            return;
          }
        }
        throw new Error("Personal data changed repeatedly while saving");
      });
      queue = save.catch(() => {});
      return save;
    },
  };
}
