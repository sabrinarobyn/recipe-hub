import { uid } from "./format";
import { emptyUserData, mergeLocalBook, stableStringify, type Book, type MemberKey } from "./storage";
import { validData } from "./validation";

/** Keep only touched keys. Missing on the right means an explicit reset. */
function difference<T>(before: Record<string, T>, after: Record<string, T>) {
  const left: Record<string, T> = {};
  const right: Record<string, T> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (stableStringify(before[key]) === stableStringify(after[key])) continue;
    if (key in before) left[key] = before[key];
    if (key in after) right[key] = after[key];
  }
  return [left, right];
}

function changes(before: Book, local: Book) {
  const [recipes, nextRecipes] = difference(before.recipeEdits, local.recipeEdits);
  const [products, nextProducts] = difference(before.productEdits, local.productEdits);
  return {
    before: { recipeEdits: recipes, productEdits: products, categories: before.categories },
    local: { recipeEdits: nextRecipes, productEdits: nextProducts, categories: local.categories },
  };
}

function isBook(value: unknown): value is Book {
  return !!value && typeof value === "object" && "recipeEdits" in value &&
    "productEdits" in value && "categories" in value && validData({ ...emptyUserData(), ...value });
}

/** One durable journal per editor tab. Acknowledge only the exact edits sent. */
export function bookChanges() {
  const tab = uid();
  let key = "";
  const recovered = new Map<string, string>();
  function snapshot() {
    return new Map([...recovered, [key, localStorage.getItem(key)] as const]);
  }
  return {
    connect(member: MemberKey, book: Book) {
      if (!member) return book;
      const prefix = "recipe-hub:book-pending:" + encodeURIComponent(member) + ":";
      key = prefix + tab;
      const edits: { before: Book; local: Book; at: number }[] = [];
      try {
        for (const name of Object.keys(localStorage)) {
          if (!name.startsWith(prefix)) continue;
          const raw = localStorage.getItem(name);
          if (!raw) continue;
          try {
            const { before, local, at } = JSON.parse(raw);
            if (!Number.isFinite(at) || !isBook(before) || !isBook(local)) continue;
            recovered.set(name, raw);
            edits.push({ before, local, at });
          } catch { /* Leave damaged records untouched. */ }
        }
      } catch { return book; }
      for (const edit of edits.sort((a, b) => a.at - b.at)) book = mergeLocalBook(edit.before, edit.local, book);
      return book;
    },
    remember(before: Book, local: Book) {
      if (!key) return true;
      try {
        localStorage.setItem(key, JSON.stringify({ ...changes(before, local), at: Date.now(), revision: uid() }));
        return true;
      } catch { return false; }
    },
    sending() {
      if (!key) return () => {};
      try {
        const sent = snapshot();
        return () => {
          try {
            for (const [name, raw] of sent) {
              if (raw && localStorage.getItem(name) === raw) localStorage.removeItem(name);
              recovered.delete(name);
            }
          } catch { /* Retain unacknowledged edits for recovery. */ }
        };
      } catch { return () => {}; }
    },
  };
}
