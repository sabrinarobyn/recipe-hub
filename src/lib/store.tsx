import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import seedJson from "../data/seed.json";
import { withPrice, type FoundPrice, type PriceStore } from "./priceCheck";
import type { PlanEntry, Product, Recipe, Seed, StoreId, UserData, WeekList } from "../types";
import { summarizeRecipe, type Catalog } from "./costing";
import { recipeNutrition } from "./nutrition";
import { buildPantry, canEditRecipe as memberCanEditRecipe, canSetMainPhoto as memberCanSetMainPhoto, removePlannedMeals, removeRecipeFromPlan, type PantryEvent } from "./kitchen";
import { connectRemote, hasClaude, emptyUserData, loadLocal, mergeLocalBook, memberKey, pickBook, pickPersonal, replaceLocalBook, saveLocal as persistLocal, type Book, type Personal, type RemoteStore } from "./storage";
import { mergePersonal } from "./personal";
import { bookChanges } from "./bookChanges";
import { pendingPersonal } from "./pendingPersonal";
import { connectSupabase, type Account } from "./supabase";
import { loadLocalPhotos, replaceLocalPhotos, restoreLocalPhotos, saveLocalPhoto, type Photos } from "./photos";

export const seed = seedJson as Seed;

function merge<T>(base: T[], keyOf: (t: T) => string, edits: Record<string, T | null>): T[] {
  const out: T[] = [];
  const seen = new Set<string>();
  for (const item of base) {
    const k = keyOf(item);
    seen.add(k);
    if (k in edits) {
      const e = edits[k];
      // Fields added since the edit was saved (like nutrition) come from the original.
      if (e) out.push({ ...item, ...e });
    } else out.push(item);
  }
  for (const [k, e] of Object.entries(edits)) if (!seen.has(k) && e) out.push(e);
  return out;
}

export function buildCatalog(data: UserData): Catalog & { productList: Product[]; recipeList: Recipe[]; categories: string[] } {
  const productList = merge(seed.products, (p) => p.key, data.productEdits);
  const recipeList = merge(seed.recipes, (r) => r.id, data.recipeEdits);
  const categories = [...new Set([...seed.categories, ...data.categories, ...recipeList.map((r) => r.category)])]
    .filter(Boolean)
    .sort();
  return {
    products: new Map(productList.map((p) => [p.key, p])),
    recipes: new Map(recipeList.map((r) => [r.id, r])),
    basis: data.settings.priceBasis,
    store: data.settings.store ?? "woolworths",
    productList,
    recipeList,
    categories,
  };
}

export type AppCatalog = ReturnType<typeof buildCatalog>;

export const emptyList = (): WeekList => ({ got: [], extras: [], buyAnyway: [] });

export type SyncState = {
  /** Where the recipe book lives: this browser, live shared copy, or unreachable. */
  book: "local" | "connecting" | "live" | "signed-out" | "error";
  /** Where this person's plan and lists are saved. */
  personal: "browser" | "account";
};

type Kind = "book" | "personal" | "both";

function useAppDataInternal(account: Account | null) {
  const identity = memberKey("supabase", account?.userId);
  const [identifying, setIdentifying] = useState(() => !account && hasClaude());
  const cacheOwner = useRef<string | null>(identifying ? "connecting" : identity);
  // The Claude account is unknown on first render. Never show or upload
  // another Member's cached Plan while waiting for identity.
  const [cached] = useState(() => !account && hasClaude() ? null : loadLocal(cacheOwner.current));
  const saveLocal = useCallback((next: UserData, part: Kind = "both") =>
    persistLocal(next, part, cacheOwner.current), []);
  const [data, setData] = useState<UserData>(() => cached ?? emptyUserData());
  const [sync, setSync] = useState<SyncState>({ book: "connecting", personal: "browser" });
  const [canEditBook, setCanEditBook] = useState(!account && !hasClaude());
  /** Any Member may add Recipes and change their own (Supabase); elsewhere only those who edit the book. */
  const [canAddRecipes, setCanAddRecipes] = useState(false);
  /** Recipe id → its Author's user id. */
  const [authors, setAuthors] = useState<Record<string, string>>({});
  const [photos, setPhotos] = useState<Photos>({});
  const remote = useRef<RemoteStore | null>(null);
  const personalRemote = useRef(false);
  const changed = useRef<{ book: boolean; personal: boolean }>({ book: false, personal: false });
  const [journal] = useState(bookChanges);
  const bookBase = useRef(pickBook(data));
  const bookHead = useRef(pickBook(data));
  /** Includes the interval between sending a change and receiving its acknowledgement. */
  const bookDirty = useRef(false);
  const canEditRef = useRef(true);
  canEditRef.current = canEditBook;
  const canAddRef = useRef(false);
  canAddRef.current = canAddRecipes || canEditBook;
  const authorsRef = useRef(authors);
  authorsRef.current = authors;
  /** Waiting for the next book save (a new Recipe's Main Photo waits for its record). */
  const bookSave = useRef<Promise<void>>(Promise.resolve());
  const bookSaveWaiters = useRef<((saved: boolean) => void)[]>([]);
  const notifier = useRef<(m: string) => void>(() => {});
  const initial = useRef(data);
  const [pending] = useState(() => pendingPersonal(identity, !account && hasClaude()));
  const synced = useRef(pickPersonal(data));
  const latest = useRef(data);
  latest.current = data;
  const photosRef = useRef(photos);
  photosRef.current = photos;

  const savePersonal = useCallback(async (store: RemoteStore, local: Personal) => {
    const removed = pending.sending(local);
    try {
      await store.savePersonal(local, "merge", removed);
      synced.current = local;
      pending.acknowledge(local);
    } catch {
      personalRemote.current = false;
      setSync((s) => ({ ...s, personal: "browser" }));
    }
  }, [pending]);

  const applyBook = useCallback(({ recipeAuthors, ...book }: Book) => {
    if (recipeAuthors) {
      authorsRef.current = recipeAuthors;
      setAuthors(recipeAuthors);
    }
    bookHead.current = book;
    setData((d) => {
      const next = { ...d, ...book };
      saveLocal(next, "book");
      return next;
    });
  }, [saveLocal]);

  useEffect(() => {
    let cancelled = false;
    const unsubs: (() => void)[] = [];
    (async () => {
      const localPhotos = await loadLocalPhotos();
      if (cancelled) return;
      setPhotos((p) => ({ ...localPhotos, ...p }));
      const conn = account ? ({ kind: "ok", store: await connectSupabase(account) } as const) : await connectRemote((id) => {
        if (cancelled) return;
        cacheOwner.current = id ?? "guest";
        pending.identify(id);
        setIdentifying(false);
      });
      if (cancelled) return;
      setIdentifying(false);
      if (conn.kind === "none") return setSync({ book: "local", personal: "browser" });
      if (conn.kind === "signed-out") {
        pending.connect(null);
        cacheOwner.current = "guest";
        const guest = loadLocal("guest");
        if (guest && !changed.current.personal) setData(guest);
        setCanEditBook(false);
        return setSync({ book: "signed-out", personal: "browser" });
      }
      const store = conn.store;
      cacheOwner.current = store.memberKey ?? "guest";
      pending.connect(store.memberKey);

      let [book, personal, sharedPhotos] = await Promise.all([store.loadBook(), store.loadPersonal(), store.loadPhotos()]);
      if (cancelled) return;
      const savedPersonal = personal != null;

      // First run of the shared book: the owner moves in what they already have.
      if (!book && store.isOwner) {
        const legacy = await store.loadLegacy();
        if (cancelled) return;
        const source = legacy.data ?? latest.current;
        book = pickBook(source);
        personal = personal ?? (legacy.data ? pickPersonal(legacy.data) : null);
        await store.saveBook(book);
        sharedPhotos = Object.keys(legacy.photos).length ? legacy.photos : photosRef.current;
        for (const [id, url] of Object.entries(sharedPhotos)) await store.setPhoto(id, url);
      }
      if (cancelled) return;
      remote.current = store;

      const initialBook = book ?? { productEdits: {}, recipeEdits: {}, categories: [] };
      bookBase.current = initialBook;
      const recovered = store.canEditBook || store.canAddRecipes
        ? journal.connect(store.memberKey, initialBook) : initialBook;
      if (recovered !== initialBook) changed.current.book = bookDirty.current = true;
      applyBook({ ...recovered, recipeAuthors: initialBook.recipeAuthors });
      const ownCache = loadLocal(cacheOwner.current);
      const base = personal ?? pickPersonal(ownCache ?? initial.current);
      synced.current = base;
      const loaded = pending.recover(base);
      personalRemote.current = true;
      if (personal || ownCache || loaded !== base) {
        // Rebase edits made while connecting onto the recovered account.
        if (loaded !== base) changed.current.personal = true;
        setData((d) => {
          const next = { ...d, ...mergePersonal(pickPersonal(initial.current), pickPersonal(d), loaded) };
          saveLocal(next);
          return next;
        });
      }
      if (!savedPersonal) {
        // First save also checks whether this viewer can write to the account.
        const first = mergePersonal(pickPersonal(initial.current), pickPersonal(latest.current), loaded);
        await savePersonal(store, first);
      }
      await replaceLocalPhotos(sharedPhotos);
      if (cancelled) return;
      setPhotos(sharedPhotos);
      setSync({ book: "live", personal: personalRemote.current ? "account" : "browser" });
      setCanEditBook(store.canEditBook);
      setCanAddRecipes(Boolean(store.canAddRecipes));
      unsubs.push(
        store.onBook((incoming) => {
          const next = bookDirty.current ? mergeLocalBook(bookBase.current, bookHead.current, incoming) : incoming;
          bookBase.current = incoming;
          applyBook({ ...next, recipeAuthors: incoming.recipeAuthors });
        }),
        store.onPhotos((p) => {
          setPhotos(p);
          replaceLocalPhotos(p).catch(() => {});
        }),
      );
    })().catch(() => !cancelled && setSync((s) => ({ ...s, book: "error" })));
    return () => {
      cancelled = true;
      window.clearTimeout(timer.current);
      remote.current = null;
      unsubs.forEach((u) => u());
    };
  }, [applyBook, account, journal, pending, savePersonal, saveLocal]);

  const blocked = useCallback(() => {
    notifier.current(account
      ? "You can change the recipes you added. Only admins and editors can change other recipes and prices. Your plan and shopping list are yours to change."
      : "Only the owner can change recipes, prices and photos. Your plan and shopping list are yours to change.");
  }, [account]);

  /** Whether the signed-in Member may edit this Recipe; without accounts, whoever edits the book. */
  const canEditRecipe = useCallback(
    (id: string) =>
      account ? canAddRef.current && memberCanEditRecipe(account, { authorId: authorsRef.current[id] ?? null }) : canEditRef.current,
    [account],
  );
  const canSetMainPhoto = useCallback(
    (id: string) =>
      account ? canAddRef.current && memberCanSetMainPhoto(account, { authorId: authorsRef.current[id] ?? null }) : canEditRef.current,
    [account],
  );

  const waitForBook = useCallback(async () => {
    if (!changed.current.book) return bookSave.current;
    const saved = await new Promise<boolean>((resolve) => bookSaveWaiters.current.push(resolve));
    if (!saved) throw new Error("Could not save the Recipe Book");
  }, []);

  const setPhoto = useCallback(
    async (recipeId: string, dataUrl: string | null) => {
      // A Recipe just added has no record yet: its Main Photo waits until it's saved.
      if (remote.current && bookDirty.current) await waitForBook();
      if (!canSetMainPhoto(recipeId)) return blocked();
      setPhotos((p) => {
        const next = { ...p };
        if (dataUrl) next[recipeId] = dataUrl;
        else delete next[recipeId];
        return next;
      });
      await saveLocalPhoto(recipeId, dataUrl);
      await remote.current?.setPhoto(recipeId, dataUrl);
    },
    [blocked, canSetMainPhoto, waitForBook],
  );

  const replacePhotos = useCallback(
    async (next: Photos) => {
      if (!canEditRef.current) return;
      const store = remote.current;
      if (store) {
        // A previous attempt may have uploaded only some photos. Compare with
        // the account on every attempt, and finish uploads before removals.
        const before = await store.loadPhotos();
        for (const [id, url] of Object.entries(next)) if (before[id] !== url) await store.setPhoto(id, url);
        for (const id of Object.keys(before)) if (!(id in next)) await store.setPhoto(id, null);
      }
      await replaceLocalPhotos(next);
      setPhotos(next);
    },
    [],
  );

  const timer = useRef<number>();
  const replacingAll = useRef(false);
  const lastRendered = useRef(data);
  useEffect(() => {
    const before = lastRendered.current;
    const { book, personal } = changed.current;
    if (!book && !personal) {
      lastRendered.current = data;
      return;
    }
    const part = book && personal ? "both" : book ? "book" : "personal";
    const local = sync.book === "local" || sync.book === "signed-out";
    const refreshed = !local && personal && pending.retired() ? loadLocal(cacheOwner.current) : null;
    if (refreshed) {
      // This tab edited again before the debounce timer noticed a replacement.
      // Carry only the new edit forward, never the superseded change.
      pending.clear();
      synced.current = pickPersonal(refreshed);
      lastRendered.current = refreshed;
      setData({ ...data, ...mergePersonal(pickPersonal(before), pickPersonal(data), synced.current) });
      return;
    }
    // A Member can edit before permissions and the remote Plan finish
    // loading. Preserve their existing browser-only Plan in the meantime.
    const connecting = !remote.current && sync.book === "connecting" && cacheOwner.current !== "connecting";
    const stored = local || connecting ? loadLocal(cacheOwner.current) : null;
    // Rebase just this render's edits onto the latest browser data so an
    // older tab can't undo a restore by changing an unrelated preference.
    const next = stored && !replacingAll.current ? {
      ...(book ? mergeLocalBook(before, data, stored) : pickBook(stored)),
      ...(personal ? mergePersonal(pickPersonal(before), pickPersonal(data), pickPersonal(stored)) : pickPersonal(stored)),
    } : data;
    if (!saveLocal(next, part)) {
      notifier.current("Couldn’t save changes in this browser. Download a backup before closing.");
      // Keep the last persisted baseline and both dirty flags for the next edit.
      if (local) return;
    }
    replacingAll.current = false;
    lastRendered.current = local ? next : data;
    if (local) {
      changed.current = { book: false, personal: false };
      if (stored) setData(next);
      return;
    }
    if (personal && !pending.remember(synced.current, pickPersonal(data))) {
      notifier.current("Couldn’t store pending changes. Download a backup before closing.");
    }
    const store = remote.current;
    if (!store) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(async () => {
      const d = latest.current;
      if (personalRemote.current && changed.current.personal) {
        changed.current.personal = false;
        const restored = pending.retired() ? loadLocal(cacheOwner.current) : null;
        if (restored) {
          // Another tab consumed this edit or replaced the Plan during debounce.
          pending.clear();
          synced.current = pickPersonal(restored);
          setData((current) => ({ ...current, ...pickPersonal(restored) }));
        } else {
          // Queue immediately so a slow book save cannot reorder personal edits.
          void savePersonal(store, pickPersonal(d));
        }
      }
      if (!canAddRef.current || !changed.current.book) return;
      // Serialize saves, even when a second debounce fires during a slow write.
      const previous = bookSave.current;
      await previous.catch(() => {});
      if (bookSave.current !== previous || !changed.current.book || remote.current !== store) return;
      changed.current.book = false;
      const waiters = bookSaveWaiters.current.splice(0);
      const sent = bookHead.current;
      const before = bookBase.current;
      const acknowledge = journal.sending();
      try {
        const saving = store.saveBook(sent, before);
        bookSave.current = saving;
        await saving;
        bookBase.current = mergeLocalBook(before, sent, bookBase.current);
        bookDirty.current = changed.current.book;
        acknowledge();
        if (changed.current.book) journal.remember(bookBase.current, bookHead.current);
        if (account) {
          const additions = Object.keys(sent.recipeEdits).filter((id) =>
            sent.recipeEdits[id] && !(id in before.recipeEdits) && !seedRecipeIds.has(id));
          if (additions.length) {
            authorsRef.current = { ...authorsRef.current, ...Object.fromEntries(additions.map(id => [id, account.userId])) };
            setAuthors(authorsRef.current);
          }
        }
        setSync((s) => ({ ...s, book: "live" }));
        for (const resolve of waiters) resolve(true);
      } catch {
        changed.current.book = true;
        setSync((s) => ({ ...s, book: "error" }));
        for (const resolve of waiters) resolve(false);
      }
    }, 700);
  }, [account, data, journal, pending, savePersonal, saveLocal, sync.book]);

  const update = useCallback(
    /** `allowed` lets a Member who can't edit the book change what's theirs (their Recipes, new Products). */
    (fn: (d: UserData) => UserData, kind: Kind = "personal", allowed = canEditRef.current) => {
      if (kind !== "personal" && !allowed) return blocked();
      if (kind !== "personal") {
        if (remote.current) {
          // Persist the intent before the editor closes, even if the user reloads immediately.
          const next = pickBook(fn({ ...latest.current, ...bookHead.current }));
          if (!journal.remember(bookBase.current, next)) {
            notifier.current("Couldn’t keep a pending copy. Leave this page open until the book syncs.");
          }
          bookHead.current = next;
        }
        changed.current.book = true;
        bookDirty.current = true;
      }
      if (kind !== "book") changed.current.personal = true;
      setData((d) => fn(d));
    },
    [blocked, journal],
  );

  const replaceAll = useCallback(
    (next: UserData) => {
      // People who can't edit the book only replace their own plan and lists.
      if (!canEditRef.current) return update((d) => ({ ...d, ...pickPersonal(next) }), "personal");
      replacingAll.current = true;
      const book = remote.current?.prepareReplacement?.(pickBook(next)) ?? pickBook(next);
      update(() => ({ ...next, ...book }), "both");
    },
    [update],
  );

  const catalog = useMemo(() => buildCatalog(data), [data]);

  /* ---- actions ---- */
  const actions = useMemo(
    () => ({
      setPriceBasis: (priceBasis: UserData["settings"]["priceBasis"]) =>
        update((d) => ({ ...d, settings: { ...d.settings, priceBasis } })),
      setStore: (store: StoreId) => update((d) => ({ ...d, settings: { ...d.settings, store } })),
      /** Editors change any Product; any Member can add a new one (while writing a Recipe). */
      saveProduct: (p: Product, previousKey?: string) => {
        const original = buildCatalog(latest.current).products.get(p.key);
        if (original && original.unit !== p.unit) {
          notifier.current("Keep this product’s unit or add a separate product.");
          return;
        }
        update(
          (d) => {
            const productEdits = { ...d.productEdits, [p.key]: p };
            if (previousKey && previousKey !== p.key) productEdits[previousKey] = null;
            return { ...d, productEdits };
          },
          "book",
          canEditRef.current || (canAddRef.current && !previousKey && !buildCatalog(latest.current).products.has(p.key)),
        );
      },
      updatePrice: (key: string, field: "today" | "regular", value: number | null, date: string) =>
        update((d) => {
          const current = buildCatalog(d).products.get(key);
          if (!current) return d;
          return { ...d, productEdits: { ...d.productEdits, [key]: { ...current, [field]: value, updated: date } } };
        }, "book"),
      updateCheckersPrice: (key: string, value: number | null, date: string) =>
        update((d) => {
          const current = buildCatalog(d).products.get(key);
          if (!current?.checkers) return d;
          const checkers = { ...current.checkers, price: value, updated: date };
          return { ...d, productEdits: { ...d.productEdits, [key]: { ...current, checkers } } };
        }, "book"),
      /** Saves prices a store's product page showed (a held Price Check result an Editor accepted). */
      applyStorePrice: (key: string, store: PriceStore, price: FoundPrice, date: string) =>
        update((d) => {
          const current = buildCatalog(d).products.get(key);
          if (!current) return d;
          return { ...d, productEdits: { ...d.productEdits, [key]: withPrice(current, store, price, date) } };
        }, "book"),
      deleteProduct: (key: string) => update((d) => ({ ...d, productEdits: { ...d.productEdits, [key]: null } }), "book"),
      resetProduct: (key: string) =>
        update((d) => {
          const productEdits = { ...d.productEdits };
          delete productEdits[key];
          return { ...d, productEdits };
        }, "book"),
      /** Saves a Recipe its Member may edit, or adds a new one with the signed-in Member as its Author. */
      saveRecipe: (r: Recipe) => {
        const isNew = !(r.id in latest.current.recipeEdits) && !seedRecipeIds.has(r.id);
        update(
          (d) => ({ ...d, recipeEdits: { ...d.recipeEdits, [r.id]: r } }),
          "book",
          isNew ? canAddRef.current : canEditRecipe(r.id),
        );
      },
      deleteRecipe: (id: string) => {
        if (!canEditRecipe(id)) return blocked();
        if (photosRef.current[id]) setPhoto(id, null).catch(() => {});
        update((d) => removeRecipeFromPlan({ ...d, recipeEdits: { ...d.recipeEdits, [id]: null } }, id), "both", true);
      },
      resetRecipe: (id: string) =>
        update((d) => {
          const recipeEdits = { ...d.recipeEdits };
          delete recipeEdits[id];
          return { ...d, recipeEdits };
        }, "book"),
      addCategory: (name: string) =>
        update((d) => (d.categories.includes(name) ? d : { ...d, categories: [...d.categories, name] }), "book"),
      addToPlan: (entry: PlanEntry) => update((d) => ({ ...d, plan: [...d.plan, entry] })),
      updatePlanEntry: (id: string, patch: Partial<PlanEntry>) =>
        update((d) => ({ ...d, plan: d.plan.map((e) => (e.id === id ? { ...e, ...patch } : e)) })),
      /** Removes Planned Meals; a Cooked one gives back what it took out of the Pantry. */
      removePlanEntries: (ids: string[]) => update((d) => removePlannedMeals(d, ids)),
      setPlan: (plan: PlanEntry[]) => update((d) => ({ ...d, plan })),
      updateList: (week: string, fn: (l: WeekList) => WeekList) =>
        update((d) => ({ ...d, lists: { ...d.lists, [week]: fn(d.lists[week] ?? emptyList()) } })),
      /** Change the week's list and the Pantry history together (ticking Got does both). */
      updateListAndPantry: (week: string, fn: (l: WeekList, history: PantryEvent[]) => [WeekList, PantryEvent[]]) =>
        update((d) => {
          const [list, pantry] = fn(d.lists[week] ?? emptyList(), d.pantry);
          return { ...d, lists: { ...d.lists, [week]: list }, pantry };
        }),
      updatePantry: (fn: (history: PantryEvent[]) => PantryEvent[]) => update((d) => ({ ...d, pantry: fn(d.pantry) })),
      restorePersonal: async (personal: Personal) => {
        const finishReplacement = pending.beginReplacement();
        const store = remote.current;
        if (store && personalRemote.current) {
          // Supersede any debounced edits. Already queued saves finish first.
          const wasDirty = changed.current.personal;
          changed.current.personal = false;
          try {
            await store.savePersonal(personal, "replace");
          } catch (error) {
            if (wasDirty) update((d) => ({ ...d }));
            throw error;
          }
        }
        // The other half may have changed in a different browser tab.
        const book = pickBook(loadLocal(cacheOwner.current) ?? latest.current);
        const save = () => saveLocal({ ...book, ...personal });
        if (store && personalRemote.current) {
          save();
          synced.current = personal;
          pending.clear();
        } else if (!pending.restore(synced.current, personal, save)) {
          throw new Error("Browser storage unavailable");
        }
        finishReplacement();
        setData((d) => ({ ...d, ...book, ...personal }));
      },
      restoreBook: async (book: Book, images?: Photos) => {
        if (!canEditRef.current) throw new Error("Cannot edit the Recipe Book");
        if (!remote.current) {
          const replacement = replaceLocalBook(book, latest.current, cacheOwner.current);
          try {
            if (images && (Object.keys(images).length || Object.keys(photosRef.current).length || typeof indexedDB !== "undefined")) {
              await restoreLocalPhotos(images);
            }
          } catch (error) {
            replacement.rollback();
            throw error;
          }
          setData(loadLocal(cacheOwner.current) ?? replacement.next);
          if (images) setPhotos(images);
          return;
        }
        const replacement = remote.current.prepareReplacement?.(book) ?? book;
        update((d) => ({ ...d, ...replacement }), "book");
        await waitForBook();
        if (images) await replacePhotos(images);
      },
      replaceAll,
      setPhoto,
      replacePhotos,
    }),
    [update, replaceAll, setPhoto, replacePhotos, waitForBook, blocked, canEditRecipe, account, pending, saveLocal],
  );

  const setNotifier = useCallback((fn: (m: string) => void) => {
    notifier.current = fn;
  }, []);

  /** Who may change what in the Recipe Book; re-made when Authors or roles change, so views re-render. */
  const permissions = useMemo(
    () => ({
      /** Any Member (or whoever edits the book, without accounts) may add a Recipe. */
      canAddRecipes: canAddRecipes || canEditBook,
      authorOf: (id: string): string | null => authors[id] ?? null,
      canEditRecipe,
      canSetMainPhoto,
    }),
    [canAddRecipes, canEditBook, authors, canEditRecipe, canSetMainPhoto],
  );

  return { data, catalog, identifying, sync, actions, photos, canEditBook, setNotifier, account, ...permissions };
}

type AppData = ReturnType<typeof useAppDataInternal>;
const Ctx = createContext<AppData | null>(null);

export function AppDataProvider({ account = null, children }: { account?: Account | null; children: ReactNode }) {
  const value = useAppDataInternal(account);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppData {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp outside provider");
  return v;
}

/** Cost summary for every recipe, recomputed only when the data changes. */
export function useSummaries() {
  const { catalog } = useApp();
  return useMemo(
    () => new Map(catalog.recipeList.map((r) => [r.id, summarizeRecipe(r, catalog)])),
    [catalog],
  );
}

/** Whether a recipe or product differs from the spreadsheet: "new", "edited" or null. */
export function editState(edits: Record<string, unknown>, baseIds: Set<string>, id: string): "new" | "edited" | null {
  if (!(id in edits)) return null;
  return baseIds.has(id) ? "edited" : "new";
}

export const seedRecipeIds = new Set(seed.recipes.map((r) => r.id));
export const seedProductKeys = new Set(seed.products.map((p) => p.key));

/** Calories and macros for every recipe, recomputed only when the data changes. */
export function useNutrition() {
  const { catalog } = useApp();
  return useMemo(() => new Map(catalog.recipeList.map((r) => [r.id, recipeNutrition(r, catalog)])), [catalog]);
}

/** The Member's Pantry, worked out from their pantry history. */
export function usePantry() {
  const { data } = useApp();
  return useMemo(() => buildPantry(data.pantry), [data.pantry]);
}
