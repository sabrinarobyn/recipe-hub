import type { Photos } from "./photos";
import { priceChecked, validData, validPhotos } from "./validation";
import { belongsToPlan, mergePersonal, personalStore, withoutRemovedMeals } from "./personal";
import type { UserData } from "../types";

const LOCAL_KEY = "recipe-hub:v1";

export function emptyUserData(): UserData {
  return { v: 1, settings: { priceBasis: "today" }, productEdits: {}, recipeEdits: {}, categories: [], plan: [], lists: {}, pantry: [] };
}

/** Older local and account records may omit fields. Never default over invalid data. */
export function normalize(raw: unknown): UserData | null {
  if (!raw || typeof raw !== "object" || !("v" in raw) || raw.v !== 1) return null;
  if ("photos" in raw && !validPhotos(raw.photos)) return null;
  const data = { ...emptyUserData(), ...raw };
  if (!validData(data)) return null;
  const book = pickBook(data);
  book.productEdits = Object.fromEntries(Object.entries(book.productEdits).map(([key, product]) =>
    [key, product && { ...product, updated: priceChecked(product.updated)! }]));
  return { ...book, ...pickPersonal(data) };
}

export interface Backup {
  personal: Personal;
  book: Book;
  photos?: Photos;
}

/** Files must contain both halves. Older backups predate the Pantry and photos. */
export function readBackup(raw: unknown): Backup | null {
  if (!raw || typeof raw !== "object" || !("settings" in raw) || !("plan" in raw) || !("lists" in raw)
    || !("productEdits" in raw) || !("recipeEdits" in raw) || !("categories" in raw)) return null;
  const data = normalize(raw);
  if (!data) return null;
  // Check references on import. Older account histories are reconciled on merge.
  if (!data.pantry.every(belongsToPlan(data.plan))) return null;
  return { personal: pickPersonal(data), book: pickBook(data), photos: "photos" in raw ? raw.photos as Photos : undefined };
}

function cacheKey(owner: string | null) {
  return owner ? `${LOCAL_KEY}:${encodeURIComponent(owner)}` : LOCAL_KEY;
}

// A legacy record is readable only by its recorded owner. Never assign an
// untagged browser Plan to the first Member who signs in after an upgrade.
function cachedRecord(owner: string | null) {
  const raw = localStorage.getItem(cacheKey(owner)) ?? (owner ? localStorage.getItem(LOCAL_KEY) : null);
  if (!raw) return null;
  const parsed = JSON.parse(raw);
  return (parsed?.cacheOwner ?? null) === owner ? parsed : null;
}

export function loadLocal(owner: string | null = null): UserData | null {
  try {
    return normalize(cachedRecord(owner));
  } catch {
    return null;
  }
}

export function saveLocal(data: UserData, part: "book" | "personal" | "both" = "both", owner: string | null = null): boolean {
  try {
    // A failed migration must never turn the next edit into a blank overwrite.
    const key = cacheKey(owner);
    const parsed = cachedRecord(owner);
    const previous = normalize(parsed);
    if (parsed !== null && !previous) return false;
    if (owner === null && !parsed) {
      // A browser-only save may displace an older tagged cache. Migrate it
      // before writing, without replacing a more recent scoped copy.
      const legacy = localStorage.getItem(LOCAL_KEY);
      if (legacy !== null) {
        const id = JSON.parse(legacy)?.cacheOwner;
        if (typeof id !== "string" || !id) return false;
        if (localStorage.getItem(cacheKey(id)) === null) localStorage.setItem(cacheKey(id), legacy);
      }
    }
    // A tab may still be displaying the other half from before a restore.
    const keep = previous && part !== "both" ? (part === "book" ? pickPersonal(previous) : pickBook(previous)) : {};
    const next = { ...data, ...keep, cacheOwner: owner ?? undefined };
    if (!validData(next)) return false;
    const json = JSON.stringify(next);
    if (!normalize(JSON.parse(json))) return false;
    localStorage.setItem(key, json);
    return true;
  } catch {
    return false; // Storage full or blocked. Ordinary edits still work in memory.
  }
}

/** A confirmed Book replacement can repair invalid Book fields. Keep the
 * original bytes for photo rollback and refuse to lose an invalid Plan. */
export function replaceLocalBook(book: Book, fallback: UserData, owner: string | null) {
  const key = cacheKey(owner);
  const original = localStorage.getItem(key);
  const previous = original === null ? cachedRecord(owner) ?? fallback : JSON.parse(original);
  if (original !== null && (previous.cacheOwner ?? null) !== owner) throw new Error("Browser account changed");
  const next = normalize({ ...previous, ...book });
  if (!next) throw new Error("Cannot preserve personal data");
  const written = JSON.stringify({ ...next, cacheOwner: owner ?? undefined });
  localStorage.setItem(key, written);
  return {
    next,
    rollback() {
      const current = localStorage.getItem(key);
      if (current === written) {
        if (original === null) localStorage.removeItem(key);
        else localStorage.setItem(key, original);
      } else if (current) {
        const latest = JSON.parse(current);
        // Keep parallel personal edits. Never undo a newer Book restore.
        if ((latest.cacheOwner ?? null) === owner && stableStringify(pickBook(latest)) === stableStringify(pickBook(next))) {
          localStorage.setItem(key, JSON.stringify({ ...previous, ...pickPersonal(latest) }));
        }
      }
    },
  };
}

/* ---------- the two halves of the data ---------- */

/** Recipes, prices, categories: the owner's shared recipe book. */
export interface Book {
  productEdits: UserData["productEdits"];
  recipeEdits: UserData["recipeEdits"];
  categories: string[];
  /** Recipe id → its Author's user id (Supabase only; the originals have none). */
  recipeAuthors?: Record<string, string>;
}
/** Each person's own plan, lists, Pantry history and settings. */
export type Personal = Pick<UserData, "v" | "settings" | "plan" | "lists" | "pantry">;

export function pickBook(d: UserData): Book {
  return { productEdits: d.productEdits, recipeEdits: d.recipeEdits, categories: d.categories };
}
/** Rebase only the keys this browser tab actually edited. */
export function mergeLocalBook(before: Book, local: Book, stored: Book): Book {
  function edits<T>(previous: Record<string, T>, current: Record<string, T>, latest: Record<string, T>) {
    const result = { ...latest };
    for (const key of new Set([...Object.keys(previous), ...Object.keys(current)])) {
      if (previous[key] === current[key] || stableStringify(previous[key]) === stableStringify(current[key])) continue;
      if (key in current) result[key] = current[key];
      else delete result[key];
    }
    return result;
  }
  const categories = stored.categories.filter((c) => !before.categories.includes(c) || local.categories.includes(c));
  return {
    categories: [...new Set([...categories, ...local.categories.filter((c) => !before.categories.includes(c))])],
    recipeEdits: edits(before.recipeEdits, local.recipeEdits, stored.recipeEdits),
    productEdits: edits(before.productEdits, local.productEdits, stored.productEdits),
  };
}

export function pickPersonal(d: UserData): Personal {
  return { v: 1, settings: d.settings, plan: d.plan, lists: d.lists, pantry: d.pantry };
}
function bookFrom(raw: Record<string, unknown> | undefined): Partial<Book> {
  return {
    productEdits: (raw?.productEdits as Book["productEdits"]) ?? {},
    recipeEdits: (raw?.recipeEdits as Book["recipeEdits"]) ?? {},
    categories: Array.isArray(raw?.categories) ? (raw!.categories as string[]) : [],
  };
}

/** JSON with sorted keys, so the same data always compares equal whatever order the store returns. */
export function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

/* ---------- Claude-hosted page ---------- */

interface DocSnap {
  id: string;
  exists: boolean;
  data(): Record<string, unknown> | undefined;
  metadata?: { hasPendingWrites: boolean };
}
interface DbError {
  code: string;
}
interface DocRef {
  get(): Promise<DocSnap>;
  set(data: Record<string, unknown>): Promise<void>;
  delete(): Promise<void>;
  collection(path: string): CollectionRef;
  onSnapshot(next: (s: DocSnap) => void, error?: (e: DbError) => void): () => void;
}
interface CollectionRef {
  doc(id: string): DocRef;
  limit(n: number): {
    get(): Promise<{ docs: DocSnap[] }>;
    onSnapshot(next: (s: { docs: DocSnap[] }) => void, error?: (e: DbError) => void): () => void;
  };
}
interface Db {
  doc(path: string): DocRef;
  collection(path: string): CollectionRef;
}
interface UserApi {
  id(): Promise<string | null>;
  isOwner(): Promise<boolean>;
  canEdit(): Promise<boolean>;
}
interface ClaudeRuntime {
  use(name: string): Promise<unknown>;
}

/** Persisted identity shared by the account adapters, cache and unsent edits. */
export function memberKey(provider: "claude" | "supabase", id: string | null | undefined) {
  return id ? `${provider}:${id}` as const : null;
}
export type MemberKey = ReturnType<typeof memberKey>;

export interface RemoteStore {
  /** Scope unsent edits to this Member and backend in this browser. */
  memberKey: MemberKey;
  /** Owner and Editors change the shared book; everyone else reads it. */
  canEditBook: boolean;
  /** Any Member may add Recipes (and Products for them) and change the Recipes they authored. */
  canAddRecipes?: boolean;
  isOwner: boolean;
  loadBook(): Promise<Book | null>;
  saveBook(b: Book, before?: Book): Promise<void>;
  /** Hide Member-added products omitted by an explicit replacement. */
  prepareReplacement?(b: Book): Book;
  /** Live updates to the book from other devices and people. */
  onBook(cb: (b: Book) => void): () => void;
  loadPersonal(): Promise<Personal | null>;
  /** Rejects when this viewer can't save to their account (view-only access). */
  savePersonal(p: Personal, mode?: "merge" | "replace", removedMeals?: readonly string[]): Promise<void>;
  loadPhotos(): Promise<Record<string, string>>;
  setPhoto(recipeId: string, dataUrl: string | null): Promise<void>;
  onPhotos(cb: (p: Record<string, string>) => void): () => void;
  /** The owner's data from before the book was shared (all private, under their own id). */
  loadLegacy(): Promise<{ data: UserData | null; photos: Record<string, string> }>;
}

export type Connection = { kind: "none" } | { kind: "signed-out" } | { kind: "ok"; store: RemoteStore };

function claudeRuntime(): ClaudeRuntime | null {
  const c = (window as unknown as { claude?: ClaudeRuntime }).claude;
  return c && typeof c.use === "function" ? c : null;
}

export const hasClaude = () => !!claudeRuntime();

function photoMap(docs: DocSnap[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of docs) {
    const url = d.data()?.url;
    if (typeof url === "string") out[d.id] = url;
  }
  return out;
}

function artifactPersonal(db: Db, id: string | null) {
  if (!id) return personalStore(async () => null, async () => { throw new Error("No Member signed in"); });
  const path = `data/users/${id}`;
  const doc = db.doc(`${path}/personal`);
  const nested = doc.collection?.("writers");
  const flat = !nested ? db.collection(`${path}/personal/writers`) : undefined;
  const writers = nested ?? (flat?.doc?.("probe")?.get ? flat : undefined);
  const preferences = db.doc(`${path}/preferences`);
  if (!writers && preferences === doc) return singleDocumentPersonal(doc);
  return documentPersonal({
    doc, preferences, writers,
    checkpoint: db.doc(`${path}/confirmed`),
    receipt: db.doc(`${path}/receipt`),
    fallback: db.doc(`${path}/fallback`),
  });
}

async function readDocument(doc: DocRef) {
  const snap = await doc.get();
  return snap.exists ? snap.data() : undefined;
}

function snapshot(body: Record<string, unknown> | undefined) {
  return body ? { body, version: stableStringify(body), revision: Number(body.revision ?? 0) } : null;
}

// Older single-document adapters can share a handle but have no collection
// for coordinating writes. Remember completions while a write is in flight.
const inFlight = new WeakMap<DocRef, Set<{ newer?: Personal }>>();

function singleDocumentPersonal(doc: DocRef) {
  const read = async () => snapshot(await readDocument(doc));
  return personalStore(read, async (body, version) => {
    const pending = inFlight.get(doc) ?? new Set<{ newer?: Personal }>();
    inFlight.set(doc, pending);
    const attempt: { newer?: Personal } = {};
    pending.add(attempt);
    try {
      const current = await read();
      if ((current?.version ?? null) !== version) return false;
      await doc.set({ ...body });
      if (attempt.newer) {
        // Restore the completed write before retrying this device's edits.
        if ((await read())?.version === stableStringify(body)) await doc.set({ ...attempt.newer });
        return false;
      }
      if ((await read())?.version !== stableStringify(body)) return false;
      for (const other of pending) other.newer = body;
      return true;
    } finally {
      pending.delete(attempt);
    }
  });
}

type WriterRecord = { id: string; expires?: number; revision?: number; saved?: Personal };

function removedMeals(record?: Record<string, unknown>): string[] {
  return Array.isArray(record?.removedMeals) ? record.removedMeals.filter((id) => typeof id === "string") : [];
}

interface PersonalDocuments {
  doc: DocRef;
  preferences: DocRef;
  checkpoint: DocRef;
  receipt: DocRef;
  fallback: DocRef;
  writers?: CollectionRef;
}

function documentPersonal({ doc, preferences, checkpoint, receipt, fallback, writers }: PersonalDocuments) {
  // All addressable clients read the same committed data. Writer claims
  // coordinate capable clients without changing the document format.
  async function read(known?: WriterRecord[]) {
    const [main, checkpointData, pref, committed, backup] =
      await Promise.all([doc, checkpoint, preferences, receipt, fallback].map(readDocument));
    // A late replacement receipt must never overwrite the only surviving
    // copy of an ordinary save. Prefer that save on a tied revision.
    let confirmed = checkpointData;
    for (const copy of [committed, backup]) {
      if (!copy?.saveId) continue;
      if (Number(copy.revision) > Number(confirmed?.revision ?? 0) ||
          (copy.revision === confirmed?.revision && !copy.replace)) confirmed = copy;
    }
    let body = main && { ...main };
    if (body?.saveId) {
      delete body.base;
      delete body.provisional;
    }
    if (confirmed?.saveId && Number(confirmed.revision) >= Number(main?.revision ?? 0)) {
      const { base, provisional, ...saved } = confirmed;
      body = saved;
      // With only get/set, either write can arrive late. On a tied
      // revision, reconcile the two edits against their common parent.
      // A replacement needs the matching primary. A late confirmation
      // alone cannot authorize discarding a concurrent ordinary save.
      const conflict = main?.saveId && main.saveId !== saved.saveId && main.revision === saved.revision;
      // A delayed final confirmation can itself overwrite another writer's
      // confirmation. Only a replacement verified against its primary gets
      // a receipt allowing it to supersede a later stale primary.
      const unpaired = saved.replace && saved.paired && committed?.saveId !== saved.saveId;
      if (conflict && main && (provisional || unpaired) && !main.replace) {
        body = main;
      } else if (conflict && main && base && !main.replace) {
        const before = normalize(base), edit = normalize(main), latest = normalize(saved);
        if (!before || !edit || !latest) throw new Error("Invalid conflicting personal data");
        const merged = mergePersonal(pickPersonal(before), pickPersonal(edit), pickPersonal(latest));
        const removed = new Set([...removedMeals(saved), ...removedMeals(main)]);
        body = { ...saved, ...withoutRemovedMeals(merged, removed), ...(removed.size && { removedMeals: [...removed] }) };
      }
    }
    if (body && pref?.preferences && pref.epoch === body.epoch) body = { ...body, settings: pref.preferences };
    if (writers) {
      for (const row of known ?? await writerRecords(writers)) {
        if (row.saved && row.revision! > Number(body?.revision ?? 0)) body = { ...row.saved, revision: row.revision };
      }
    }
    return snapshot(body);
  }

  async function commit(current: ReturnType<typeof snapshot>, body: Personal, mode: "merge" | "replace",
                        deleted: readonly string[], revision: number, recovery?: DocRef) {
    const prior = normalize({ v: 1, ...current?.body });
    // A single version covers the Plan and both independent preferences.
    // The new epoch retires an older host's preferences document.
    const saveId = crypto.randomUUID();
    // Keep explicit removals across retries. A delayed addition can arrive
    // even after the device that removed it has received acknowledgement.
    const removed = new Set(mode === "replace" ? [] : [...removedMeals(current?.body), ...deleted]);
    const next = {
      ...withoutRemovedMeals(body, removed), revision, saveId, epoch: saveId,
      ...(removed.size && { removedMeals: [...removed] }),
      ...(mode === "replace" && { replace: true, paired: true }),
      // An edit based on a visible replacement has already incorporated it.
      // Track that lineage so it cannot turn a committed restore into an error.
      ...(mode === "replace" ? { restoreId: saveId } :
        current?.body.restoreId ? { restoreId: current.body.restoreId } : {}),
    };
    await doc.set(next);
    const expected = stableStringify(next);
    async function outcome() {
      const latest = await read();
      if (latest?.version === expected) return "current";
      if (mode === "replace" && latest?.body.restoreId === saveId) return "incorporated";
      return "conflict";
    }
    // Once the primary has accepted the write, a failed redundant copy
    // alone is not proof of failure. Report what a fresh reader will see.
    if (recovery) await recovery.set({ revision, saved: next }).catch(() => {});
    const published = await outcome();
    if (published !== "current") return published === "incorporated";
    if (checkpoint !== doc) {
      if (mode === "replace") {
        // Verify the paired documents before treating a replacement as
        // final. Later stale edits must rebase on that confirmed restore.
        await checkpoint.set({ ...next, provisional: true }).catch(() => {});
        const prepared = await outcome();
        if (prepared !== "current") return prepared === "incorporated";
        await checkpoint.set(next).catch(() => {});
        const primary = await readDocument(doc);
        if (primary?.saveId !== saveId) return primary?.restoreId === saveId;
        await receipt.set(next).catch(() => {});
      } else {
        const copy = { ...next, base: pickPersonal(prior ?? emptyUserData()) };
        await checkpoint.set(copy).catch(() => fallback.set(copy));
      }
    }
    return (await outcome()) !== "conflict";
  }

  return personalStore(read, async (body, version, mode, deleted) => {
    if (writers) return withWriter(writers, version, read, (current, revision, recovery) =>
      commit(current, body, mode, deleted, revision, recovery));
    const current = await read();
    if ((current?.version ?? null) !== version) return false;
    return commit(current, body, mode, deleted, (current?.revision ?? 0) + 1);
  });
}

async function writerRecords(writers: CollectionRef): Promise<WriterRecord[]> {
  const { docs } = await writers.limit(1000).get();
  if (docs.length >= 1000) throw new Error("Cannot verify all personal saves");
  return docs.map((d) => ({ id: d.id, ...d.data() }));
}

async function withWriter(
  writers: CollectionRef, version: string | null,
  read: (known: WriterRecord[]) => Promise<ReturnType<typeof snapshot>>,
  commit: (current: ReturnType<typeof snapshot>, revision: number, recovery?: DocRef) => Promise<boolean>,
) {
  const id = crypto.randomUUID();
  const claim = writers.doc(id);
  // Waiting for a live writer does not consume the merge retry budget.
  // Recheck the version after the wait, since the other writer can change it.
  let prior = await writerRecords(writers);
  const deadline = Date.now() + 31000;
  let delay = 100;
  while (prior.some((r) => (r.expires ?? 0) > Date.now())) {
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, delay));
    delay = Math.min(1000, delay * 2);
    prior = await writerRecords(writers);
  }
  let busy = false;
  const expires = Date.now() + 30000;
  try {
    const current = await read(prior);
    if ((current?.version ?? null) !== version) return false;
    const revision = Math.max(current?.revision ?? 0, ...prior.map((r) => r.revision ?? 0)) + 1;
    await claim.set({ expires, revision });
    const confirmed = await writerRecords(writers);
    if (!confirmed.some((r) => r.id === id)) return false;
    const others = confirmed.filter((r) => r.id !== id && !r.saved);
    busy = others.some((r) => (r.expires ?? 0) > Date.now());
    if (busy || others.some((r) => (r.revision ?? 0) >= revision)) return false;
    if (((await read(confirmed))?.version ?? null) !== version || Date.now() >= expires) return false;
    if (!await commit(current, revision, others.length ? writers.doc(`saved-${id}`) : undefined)) return false;
    for (const row of prior) {
      if (row.saved && row.revision! < revision) await writers.doc(row.id).delete().catch(() => {});
    }
    return true;
  } finally {
    await claim.delete().catch(() => {});
    if (busy) await new Promise((resolve) => setTimeout(resolve, 50 + Math.random() * 200));
  }
}

/**
 * When the app runs as a Claude artifact:
 * - the recipe book (recipes, prices, photos) lives in shared documents under
 *   data/book, which everyone the page is shared with can read, and only the
 *   owner and Editors can change;
 * - each person's plan, lists and settings live in their own private
 *   documents under data/users/<id>.
 * Resolves "none" anywhere else (local dev, GitHub Pages), where browser
 * storage is used, and "signed-out" when the viewer can't reach the data.
 */
export async function connectRemote(identified?: (member: MemberKey) => void): Promise<Connection> {
  const claude = claudeRuntime();
  if (!claude) return { kind: "none" };
  const [db, user] = (await Promise.all([claude.use("db"), claude.use("user")])) as [Db | null, UserApi | null];
  if (!db) return { kind: "signed-out" };
  const [id, isOwner, canEdit] = user ? await Promise.all([Promise.resolve(user.id()).then((value) => {
    identified?.(memberKey("claude", value));
    return value;
  }), user.isOwner(), user.canEdit()]) : [null, false, false];

  const catalogDoc = db.doc("data/book/parts/catalog");
  const recipesDoc = db.doc("data/book/parts/recipes");
  const photos = db.collection("data/book/photos");
  const written: Record<string, string> = {};
  const queue: Record<string, Promise<void>> = {};

  /** Write a document unless it's unchanged; one write at a time per document. */
  function write(name: string, ref: DocRef, body: Record<string, unknown>): Promise<void> {
    const json = stableStringify(body);
    if (written[name] === json) return Promise.resolve();
    written[name] = json;
    const next = (queue[name] ?? Promise.resolve()).then(() => ref.set(body));
    queue[name] = next.catch(() => {
      delete written[name];
    });
    return next;
  }

  const catalogBody = (b: Book) => ({ productEdits: b.productEdits, categories: b.categories });
  const recipesBody = (b: Book) => ({ recipeEdits: b.recipeEdits });

  return {
    kind: "ok",
    store: {
      memberKey: memberKey("claude", id),
      canEditBook: canEdit || isOwner,
      isOwner,
      async loadBook() {
        const [c, r] = await Promise.all([catalogDoc.get(), recipesDoc.get()]);
        if (!c.exists && !r.exists) return null;
        const book = { ...bookFrom(c.data()), recipeEdits: bookFrom(r.data()).recipeEdits } as Book;
        written.catalog = stableStringify(catalogBody(book));
        written.recipes = stableStringify(recipesBody(book));
        return book;
      },
      async saveBook(b) {
        await Promise.all([write("catalog", catalogDoc, catalogBody(b)), write("recipes", recipesDoc, recipesBody(b))]);
      },
      onBook(cb) {
        let catalog: Record<string, unknown> | undefined;
        let recipes: Record<string, unknown> | undefined;
        const seen = new Set<string>();
        let changed = false;
        const emit = (name: "catalog" | "recipes", snap: DocSnap) => {
          if (snap.metadata?.hasPendingWrites) return;
          const body = snap.data();
          if (name === "catalog") catalog = body;
          else recipes = body;
          seen.add(name);
          const json = stableStringify(body ?? {});
          // Unchanged means it's our own write coming back.
          if (written[name] !== json) {
            written[name] = json;
            changed = true;
          }
          // Wait for both halves so a partial book never replaces the whole one.
          if (seen.size < 2 || !changed) return;
          changed = false;
          cb({ ...bookFrom(catalog), recipeEdits: bookFrom(recipes).recipeEdits } as Book);
        };
        const u1 = catalogDoc.onSnapshot((s) => emit("catalog", s), () => {});
        const u2 = recipesDoc.onSnapshot((s) => emit("recipes", s), () => {});
        return () => (u1(), u2());
      },
      ...artifactPersonal(db, id),
      async loadPhotos() {
        return photoMap((await photos.limit(1000).get()).docs);
      },
      setPhoto(recipeId, dataUrl) {
        const ref = photos.doc(recipeId);
        const name = `photo:${recipeId}`;
        const next = (queue[name] ?? Promise.resolve()).then(() => (dataUrl ? ref.set({ url: dataUrl }) : ref.delete()));
        queue[name] = next.catch(() => {});
        return next;
      },
      onPhotos(cb) {
        return photos.limit(1000).onSnapshot(
          (s) => cb(photoMap(s.docs)),
          () => {},
        );
      },
      async loadLegacy() {
        if (!id) return { data: null, photos: {} };
        const [c, r, p] = await Promise.all([
          db.doc(`data/users/${id}/core`).get(),
          db.doc(`data/users/${id}/recipes`).get(),
          db.doc(`data/users/${id}/photos`).collection("items").limit(1000).get(),
        ]);
        const data = c.exists || r.exists ? normalize({ ...(c.data() ?? {}), v: 1, recipeEdits: r.data()?.recipeEdits ?? {} }) : null;
        return { data, photos: photoMap(p.docs) };
      },
    },
  };
}

/* ---------- files ---------- */

export async function saveFile(filename: string, text: string, type: string): Promise<boolean> {
  const claude = claudeRuntime();
  if (claude) {
    const downloads = (await claude.use("downloads")) as { save(r: { filename: string; data: string }): Promise<unknown> } | null;
    if (!downloads) return false;
    try {
      await downloads.save({ filename, data: text });
      return true;
    } catch {
      return false;
    }
  }
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

export function readFile(file: File): Promise<string> {
  return file.text();
}
