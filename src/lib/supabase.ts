import type { SupabaseClient } from "@supabase/supabase-js";
import type { Book, RemoteStore } from "./storage";
import { personalStore } from "./personal";
import { memberKey, mergeLocalBook, stableStringify } from "./storage";
import type { Profile } from "./profiles";
import type { Review, ReviewPhoto } from "./kitchen";
import { authorsFromRecords, editsFromRecords, recordChanges, type RecipeAuthors, type RecipeEdits, type RecipeRecord } from "./recipeRecords";
import { catalogProductEdits, newProducts, productEditsWithAdded, type AddedProducts } from "./productRecords";
import { sendOutcome, type SendOutcome } from "./signInErrors";
import seedJson from "../data/seed.json";
import type { Product, Seed } from "../types";

const originalRecipes = new Set((seedJson as Seed).recipes.map((r) => r.id));
const originalProducts = new Set((seedJson as Seed).products.map((p) => p.key));

/**
 * Supabase hosting: invite-only accounts, one shared recipe book, private plans.
 * Only used when the build has VITE_SUPABASE_URL and VITE_SUPABASE_KEY; without
 * them this module is never loaded and the app keeps its browser/artifact storage.
 */
export const supabaseConfigured = Boolean(import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_KEY);

export type Role = "admin" | "editor" | "viewer";
export interface Account {
  email: string;
  /** null when signed in but no longer on the invite list. */
  role: Role | null;
  userId: string;
}
export interface Member {
  email: string;
  role: Role;
  added_at: string;
}

let clientPromise: Promise<SupabaseClient> | null = null;

export function getClient(): Promise<SupabaseClient> {
  if (!import.meta.env.VITE_SUPABASE_URL || !import.meta.env.VITE_SUPABASE_KEY) {
    return Promise.reject(new Error("Supabase isn't configured"));
  }
  clientPromise ??= import("@supabase/supabase-js").then(({ createClient }) =>
    createClient(import.meta.env.VITE_SUPABASE_URL!, import.meta.env.VITE_SUPABASE_KEY!, {
      // Implicit flow: the sign-in link works even when it opens in a different
      // browser from the one that asked for it (e.g. a phone's mail app).
      auth: { flowType: "implicit", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    }),
  );
  return clientPromise;
}

export async function sendSignInLink(email: string): Promise<SendOutcome> {
  const sb = await getClient();
  const { error } = await sb.auth.signInWithOtp({
    email: email.trim().toLowerCase(),
    options: { shouldCreateUser: true, emailRedirectTo: location.origin + location.pathname },
  });
  if (error) console.warn("Recipe Hub: couldn't send the sign-in code", { status: error.status, code: error.code, message: error.message });
  return sendOutcome(error);
}

/** Sign in with the 6-digit code from the email. */
export async function verifySignInCode(email: string, code: string): Promise<"ok" | "wrong" | "error"> {
  const sb = await getClient();
  const { error } = await sb.auth.verifyOtp({ email: email.trim().toLowerCase(), token: code.replace(/\s/g, ""), type: "email" });
  if (!error) return "ok";
  // Supabase answers "Token has expired or is invalid" for both cases.
  if (error.status === 400 || error.status === 403 || /expired|invalid|token/i.test(error.message)) return "wrong";
  return "error";
}

export async function signOut(): Promise<void> {
  const sb = await getClient();
  await sb.auth.signOut();
}

/** The signed-in account and its role, or null when signed out. */
export async function currentAccount(): Promise<Account | null> {
  const sb = await getClient();
  const { data } = await sb.auth.getSession();
  const user = data.session?.user;
  if (!user?.email) return null;
  const { data: rows, error } = await sb.rpc("whoami");
  if (error) throw error;
  const row = (rows as { email: string; role: Role }[] | null)?.[0];
  return { email: user.email, role: row?.role ?? null, userId: user.id };
}

export async function onAuthChange(cb: (userId: string | null) => void): Promise<() => void> {
  const sb = await getClient();
  const { data } = sb.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") cb(session?.user.id ?? null);
  });
  return () => data.subscription.unsubscribe();
}

/* ---------- invite list (admins) ---------- */

export async function listMembers(): Promise<Member[]> {
  const sb = await getClient();
  const { data, error } = await sb.from("members").select("email, role, added_at").order("added_at");
  if (error) throw error;
  return data as Member[];
}

export async function saveMember(email: string, role: Role): Promise<void> {
  const sb = await getClient();
  const { error } = await sb.from("members").upsert({ email: email.trim().toLowerCase(), role });
  if (error) throw error;
}

export async function removeMember(email: string): Promise<void> {
  const sb = await getClient();
  const { error } = await sb.from("members").delete().eq("email", email);
  if (error) throw error;
}

/* ---------- Profiles: every Member's name and photo, never their email ---------- */

type ProfileRow = { user_id: string; display_name: string | null; photo: string | null; name_asked_at: string | null };
const PROFILE_COLUMNS = "user_id, display_name, photo, name_asked_at";

function profileFromRow(r: ProfileRow): Profile {
  return { userId: r.user_id, displayName: r.display_name, photo: r.photo, nameAskedAt: r.name_asked_at };
}

export async function loadProfiles(): Promise<Record<string, Profile>> {
  const sb = await getClient();
  const { data, error } = await sb.from("profiles").select(PROFILE_COLUMNS);
  if (error) throw error;
  return Object.fromEntries((data as ProfileRow[]).map((r) => [r.user_id, profileFromRow(r)]));
}

/** Saves the signed-in Member's own Profile (the database refuses anyone else's). */
export async function saveProfile(profile: Profile): Promise<void> {
  const sb = await getClient();
  const { error } = await sb.from("profiles").upsert({
    user_id: profile.userId,
    display_name: profile.displayName?.trim() || null,
    photo: profile.photo,
    name_asked_at: profile.nameAskedAt,
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
}

/** Live Profile changes from every device and Member. */
export async function onProfiles(cb: (profile: Profile) => void): Promise<() => void> {
  const sb = await getClient();
  const channel = sb
    .channel("profiles")
    .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, (payload) => {
      const row = payload.new as ProfileRow;
      if (row?.user_id) cb(profileFromRow(row));
    })
    .subscribe();
  return () => void sb.removeChannel(channel);
}

/* ---------- Reviews: one per Member and Recipe, read by every Member ---------- */

type ReviewRow = { id: string; recipe_id: string; user_id: string; stars: number; comment: string | null; created_at: string; updated_at: string };
const REVIEW_COLUMNS = "id, recipe_id, user_id, stars, comment, created_at, updated_at";

function reviewFromRow(r: ReviewRow): Review {
  return { id: r.id, recipeId: r.recipe_id, userId: r.user_id, stars: r.stars, comment: r.comment, createdAt: r.created_at, updatedAt: r.updated_at };
}

/** What a Member writes in their Review. */
export interface ReviewDraft {
  recipeId: string;
  stars: number;
  comment: string | null;
}

/** A Review written or changed, or one deleted (by its id). */
export type ReviewChange = { kind: "saved"; review: Review } | { kind: "deleted"; id: string };

/** Every Review of every Recipe. */
export async function loadReviews(sb: SupabaseClient): Promise<Review[]> {
  const { data, error } = await sb.from("reviews").select(REVIEW_COLUMNS);
  if (error) throw error;
  return (data as ReviewRow[]).map(reviewFromRow);
}

/**
 * Writes the signed-in Member's Review of a Recipe. A Member has one Review per Recipe, so this
 * replaces theirs if they already have one (keeping its id and when it was first written).
 */
export async function saveReview(sb: SupabaseClient, userId: string, draft: ReviewDraft): Promise<Review> {
  const { data, error } = await sb
    .from("reviews")
    .upsert(
      { recipe_id: draft.recipeId, user_id: userId, stars: draft.stars, comment: draft.comment?.trim() || null },
      { onConflict: "recipe_id,user_id" },
    )
    .select(REVIEW_COLUMNS)
    .single();
  if (error) throw error;
  return reviewFromRow(data as ReviewRow);
}

/** Deletes a Review: the reviewer's own, or any Review for Editors and Admins (others are left as they are). */
export async function deleteReview(sb: SupabaseClient, id: string): Promise<void> {
  const { error } = await sb.from("reviews").delete().eq("id", id);
  if (error) throw error;
}

/** Live Review changes from every Member. `onSubscribed` runs once the channel is listening. */
export function onReviews(sb: SupabaseClient, cb: (change: ReviewChange) => void, onSubscribed?: () => void): () => void {
  const channel = sb
    .channel(`reviews-${Math.random().toString(36).slice(2)}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "reviews" }, (payload) => {
      if (payload.eventType === "DELETE") {
        const id = (payload.old as { id?: string }).id;
        if (id) cb({ kind: "deleted", id });
      } else {
        const row = payload.new as ReviewRow;
        if (row?.id) cb({ kind: "saved", review: reviewFromRow(row) });
      }
    })
    .subscribe((status) => {
      if (status === "SUBSCRIBED") onSubscribed?.();
    });
  return () => void sb.removeChannel(channel);
}

/* ---------- Review photos: on a Member's own Review, read by every Member ---------- */

type ReviewPhotoRow = { id: string; review_id: string; data_url: string; created_at: string };
const REVIEW_PHOTO_COLUMNS = "id, review_id, data_url, created_at";

function reviewPhotoFromRow(r: ReviewPhotoRow): ReviewPhoto {
  return { id: r.id, reviewId: r.review_id, dataUrl: r.data_url, createdAt: r.created_at };
}

/** A Review photo added, or one deleted (by its id). */
export type ReviewPhotoChange = { kind: "added"; photo: ReviewPhoto } | { kind: "deleted"; id: string };

/** Every Review photo of every Recipe. */
export async function loadReviewPhotos(sb: SupabaseClient): Promise<ReviewPhoto[]> {
  const { data, error } = await sb.from("review_photos").select(REVIEW_PHOTO_COLUMNS);
  if (error) throw error;
  return (data as ReviewPhotoRow[]).map(reviewPhotoFromRow);
}

/** Attaches a photo (a small JPEG data URL) to the signed-in Member's own Review. */
export async function addReviewPhoto(sb: SupabaseClient, reviewId: string, dataUrl: string): Promise<ReviewPhoto> {
  const { data, error } = await sb.from("review_photos").insert({ review_id: reviewId, data_url: dataUrl }).select(REVIEW_PHOTO_COLUMNS).single();
  if (error) throw error;
  return reviewPhotoFromRow(data as ReviewPhotoRow);
}

/** Deletes a Review photo: from the reviewer's own Review, or any for Editors and Admins (others are left as they are). */
export async function deleteReviewPhoto(sb: SupabaseClient, id: string): Promise<void> {
  const { error } = await sb.from("review_photos").delete().eq("id", id);
  if (error) throw error;
}

/** Live Review photo changes from every Member. `onSubscribed` runs once the channel is listening. */
export function onReviewPhotos(sb: SupabaseClient, cb: (change: ReviewPhotoChange) => void, onSubscribed?: () => void): () => void {
  const channel = sb
    .channel(`review-photos-${Math.random().toString(36).slice(2)}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "review_photos" }, (payload) => {
      if (payload.eventType === "DELETE") {
        const id = (payload.old as { id?: string }).id;
        if (id) cb({ kind: "deleted", id });
      } else {
        const row = payload.new as ReviewPhotoRow;
        if (row?.id) cb({ kind: "added", photo: reviewPhotoFromRow(row) });
      }
    })
    .subscribe((status) => {
      if (status === "SUBSCRIBED") onSubscribed?.();
    });
  return () => void sb.removeChannel(channel);
}

/* ---------- the app's data ---------- */

/**
 * The Recipe Book is stored in two places:
 * - the shared `book_parts` 'catalog' block: Product catalogue edits and categories;
 * - the `recipes` table: one record per Recipe (see lib/recipeRecords);
 * - the `products` table: Products any Member added, under the catalogue's edits (see lib/productRecords).
 */
const catalogBody = (b: Book, added: AddedProducts) => ({ productEdits: catalogProductEdits(b.productEdits, added), categories: b.categories });

function bookFrom(catalog: Record<string, unknown> | undefined, recipeEdits: RecipeEdits, added: AddedProducts, recipeAuthors: RecipeAuthors): Book {
  const c = catalog ?? {};
  return {
    productEdits: productEditsWithAdded((c.productEdits as Book["productEdits"]) ?? {}, added),
    categories: Array.isArray(c.categories) ? (c.categories as string[]) : [],
    recipeEdits,
    recipeAuthors,
  };
}

/** Every Product a Member added, by key. */
export async function loadAddedProducts(sb: SupabaseClient): Promise<AddedProducts> {
  const { data, error } = await sb.from("products").select("key, body");
  if (error) throw error;
  return Object.fromEntries((data as { key: string; body: Product }[]).map((r) => [r.key, r.body]));
}

/** Adds Products new to the catalogue, with the Member adding them as their Author. */
export async function addProducts(sb: SupabaseClient, userId: string, products: Product[]): Promise<void> {
  if (!products.length) return;
  const { error } = await sb.from("products").insert(products.map((p) => ({ key: p.key, body: p, author_id: userId })));
  if (error) throw error;
}

/** Every Recipe record, as the app reads them. */
export async function loadRecipeRecords(sb: SupabaseClient): Promise<RecipeRecord[]> {
  const { data, error } = await sb.from("recipes").select("id, body, deleted, author_id");
  if (error) throw error;
  return data as RecipeRecord[];
}

/**
 * Saves Recipe records and removes others. An `added` Recipe is saved with the Member saving it
 * as its Author; saving any other record leaves its Author as it is. `updated_by` is the Member
 * saving. Removing a record brings back the original Recipe ("Undo my changes").
 */
export async function writeRecipeRecords(
  sb: SupabaseClient,
  userId: string,
  { save, remove }: { save: RecipeRecord[]; remove: string[] },
): Promise<void> {
  const row = ({ id, body, deleted }: RecipeRecord) => ({ id, body, deleted, updated_by: userId });
  // Separate calls, so records saved without an Author never have theirs cleared.
  const added = save.filter((r) => r.added).map((r) => ({ ...row(r), author_id: userId }));
  const changed = save.filter((r) => !r.added).map(row);
  for (const rows of [added, changed]) {
    if (!rows.length) continue;
    const { error } = await sb.from("recipes").upsert(rows);
    if (error) throw error;
  }
  if (remove.length) {
    const { error } = await sb.from("recipes").delete().in("id", remove);
    if (error) throw error;
  }
}

export async function connectSupabase(account: Account, client?: SupabaseClient): Promise<RemoteStore> {
  const sb = client ?? await getClient();
  const canEdit = account.role === "admin" || account.role === "editor";
  let catalog: Record<string, unknown> | undefined;
  /** The recipe records as last saved or heard about, as edits, and their Authors. */
  let stored: RecipeEdits = {};
  let authors: RecipeAuthors = {};
  /** Products Members added. */
  let added: AddedProducts = {};
  const book = () => bookFrom(catalog, stored, added, authors);
  let recipeQueue: Promise<void> = Promise.resolve();
  const written: Record<string, string> = {};
  const queue: Record<string, Promise<void>> = {};

  let version: string | null = null;
  async function saveCatalog(body: Record<string, unknown>) {
    const json = stableStringify(body);
    if (written.catalog === json) return;
    const expected = version;
    const updated_at = new Date(Math.max(Date.now(), expected ? Date.parse(expected) + 1 : 0)).toISOString();
    const values = { body, updated_at, updated_by: account.userId };
    const result = expected === null
      ? await sb.from("book_parts").insert({ part: "catalog", ...values }).select("part")
      : await sb.from("book_parts").update(values).eq("part", "catalog").eq("updated_at", expected).select("part");
    if (result.error) throw result.error;
    if (!result.data?.length) throw new Error("The catalogue changed. Reload to retry your edits.");
    if (version === expected) {
      version = updated_at;
      catalog = body;
      written.catalog = json;
    }
  }

  /** Save only the Recipes that changed; one write at a time. */
  function saveRecipes(b: Book, base?: Book): Promise<void> {
    const next = recipeQueue.then(async () => {
      const edits = base ? mergeLocalBook(base, b, book()).recipeEdits : b.recipeEdits;
      const before = stored;
      const changes = recordChanges(before, edits, originalRecipes);
      if (!changes.save.length && !changes.remove.length) return;
      // A realtime update for another Recipe must never publish an unconfirmed edit.
      await writeRecipeRecords(sb, account.userId, changes);
      const confirmed = { ...stored };
      for (const r of changes.save) {
        confirmed[r.id] = edits[r.id];
        if (r.added) authors = { ...authors, [r.id]: account.userId };
      }
      for (const id of changes.remove) delete confirmed[id];
      stored = confirmed;
    });
    recipeQueue = next.catch(() => {});
    return next;
  }

  async function loadPhotos(): Promise<Record<string, string>> {
    const { data, error } = await sb.from("photos").select("recipe_id, data_url");
    if (error) throw error;
    return Object.fromEntries((data as { recipe_id: string; data_url: string }[]).map((r) => [r.recipe_id, r.data_url]));
  }

  /** A Member who can't change the catalogue adds new Products to the `products` table. */
  function saveAddedProducts(b: Book): Promise<void> {
    const current = productEditsWithAdded((catalog?.productEdits as Book["productEdits"]) ?? {}, added);
    const fresh = newProducts(current, b.productEdits, originalProducts);
    if (!fresh.length) return Promise.resolve();
    const before = added;
    added = { ...added, ...Object.fromEntries(fresh.map((p) => [p.key, p])) };
    return addProducts(sb, account.userId, fresh).catch((e) => {
      // Forget they were added, so the next save tries again.
      added = before;
      throw e;
    });
  }

  return {
    memberKey: memberKey("supabase", account.userId),
    canEditBook: canEdit,
    canAddRecipes: account.role != null,
    isOwner: account.role === "admin",
    async loadBook() {
      const [parts, records, products] = await Promise.all([
        sb.from("book_parts").select("body, updated_at").eq("part", "catalog").maybeSingle(),
        loadRecipeRecords(sb),
        loadAddedProducts(sb),
      ]);
      added = products;
      if (parts.error) throw parts.error;
      if (!parts.data && !records.length && !Object.keys(added).length) return null;
      if (parts.data) {
        version = parts.data.updated_at;
        catalog = parts.data.body as Record<string, unknown>;
        written.catalog = stableStringify(catalog);
      }
      stored = editsFromRecords(records);
      authors = authorsFromRecords(records);
      return book();
    },
    prepareReplacement(b) {
      // Capture these as explicit changes before journaling, including on reload.
      const productEdits = { ...b.productEdits };
      for (const key of Object.keys(added)) if (!(key in productEdits)) productEdits[key] = null;
      return { ...b, productEdits };
    },
    async saveBook(b, before) {
      // An absent key is a reset only if this editor actually removed it.
      const current = book();
      const next = before ? mergeLocalBook(before, b, current) : b;
      const catalogChanged = !before ||
        stableStringify(catalogBody(current, added)) !== stableStringify(catalogBody(next, added));
      if (catalogChanged) {
        if (canEdit) await saveCatalog(catalogBody(next, added));
        else await saveAddedProducts(next);
      }
      // A realtime event may have arrived during the catalogue write.
      await saveRecipes(b, before);
    },
    onBook(cb) {
      const channel = sb
        .channel("book")
        .on("postgres_changes", { event: "*", schema: "public", table: "book_parts" }, (payload) => {
          const row = payload.new as { part?: string; body?: Record<string, unknown>; updated_at: string };
          if (row?.part !== "catalog" || !row.body) return;
          version = row.updated_at;
          const json = stableStringify(row.body);
          // Unchanged means it's our own write coming back.
          if (written.catalog === json) return;
          written.catalog = json;
          catalog = row.body;
          cb(book());
        })
        .on("postgres_changes", { event: "*", schema: "public", table: "recipes" }, (payload) => {
          const next = { ...stored };
          if (payload.eventType === "DELETE") {
            const id = (payload.old as { id?: string }).id;
            if (!id || !(id in next)) return;
            delete next[id];
          } else {
            const record = payload.new as RecipeRecord;
            if (record.author_id) authors = { ...authors, [record.id]: record.author_id };
            const edit = editsFromRecords([record])[record.id];
            // Unchanged means it's our own write coming back.
            if (record.id in next && stableStringify(next[record.id]) === stableStringify(edit)) return;
            next[record.id] = edit;
          }
          stored = next;
          cb(book());
        })
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "products" }, (payload) => {
          const row = payload.new as { key?: string; body?: Product };
          if (!row?.key || !row.body || stableStringify(added[row.key]) === stableStringify(row.body)) return;
          added = { ...added, [row.key]: row.body };
          cb(book());
        })
        .subscribe();
      return () => void sb.removeChannel(channel);
    },
    ...personalStore(
      async () => {
        const { data, error } = await sb.from("personal").select("body, updated_at").eq("user_id", account.userId).maybeSingle();
        if (error) throw error;
        return data && { body: data.body, version: data.updated_at };
      },
      async (body, version) => {
        // Always advance the version, including rapid writes and devices with different clocks.
        const updated_at = new Date(Math.max(Date.now(), version ? Date.parse(version) + 1 : 0)).toISOString();
        if (version === null) {
          const { error } = await sb.from("personal").insert({ user_id: account.userId, body, updated_at });
          if (error?.code === "23505") return false; // Another device created the row first.
          if (error) throw error;
          return true;
        }
        const { data, error } = await sb.from("personal").update({ body, updated_at })
          .eq("user_id", account.userId).eq("updated_at", version).select("user_id");
        if (error) throw error;
        return data.length > 0;
      },
    ),
    loadPhotos,
    setPhoto(recipeId, dataUrl) {
      const name = `photo:${recipeId}`;
      const next = (queue[name] ?? Promise.resolve()).then(async () => {
        const { error } = dataUrl
          ? await sb.from("photos").upsert({ recipe_id: recipeId, data_url: dataUrl, updated_at: new Date().toISOString() })
          : await sb.from("photos").delete().eq("recipe_id", recipeId);
        if (error) throw error;
      });
      queue[name] = next.catch(() => {});
      return next;
    },
    onPhotos(cb) {
      let current: Record<string, string> | null = null;
      const load = async () => {
        current = await loadPhotos();
        return current;
      };
      const channel = sb
        .channel("photos")
        .on("postgres_changes", { event: "*", schema: "public", table: "photos" }, async (payload) => {
          const map = { ...(current ?? (await load())) };
          if (payload.eventType === "DELETE") {
            const id = (payload.old as { recipe_id?: string }).recipe_id;
            if (id) delete map[id];
          } else {
            const row = payload.new as { recipe_id: string; data_url: string };
            map[row.recipe_id] = row.data_url;
          }
          current = map;
          cb(map);
        })
        .subscribe();
      return () => void sb.removeChannel(channel);
    },
    async loadLegacy() {
      return { data: null, photos: {} };
    },
  };
}

/** A price change the daily Price Check held because it moved more than 30% (scripts/update-prices.ts). */
export interface HeldPrice {
  product_key: string;
  store: "woolworths" | "checkers";
  today: number;
  regular: number;
  was_today: number | null;
  was_regular: number | null;
  link: string;
  found_on: string;
  dismissed: boolean;
}

export async function loadHeldPrices(): Promise<HeldPrice[]> {
  const sb = await getClient();
  const { data, error } = await sb.from("price_holds").select("*").eq("dismissed", false).order("found_on");
  if (error) throw error;
  return (data as HeldPrice[]).map((h) => ({ ...h, today: Number(h.today), regular: Number(h.regular) }));
}

/**
 * Accepting removes the hold (the Editor's app saves the price into the catalogue). Dismissing
 * keeps it, marked, so the Price Check doesn't hold the same price again.
 */
export async function resolveHeldPrice(h: Pick<HeldPrice, "product_key" | "store">, accept: boolean): Promise<void> {
  const sb = await getClient();
  const rows = sb.from("price_holds");
  const query = accept ? rows.delete() : rows.update({ dismissed: true });
  const { error } = await query.eq("product_key", h.product_key).eq("store", h.store);
  if (error) throw error;
}

/** Where Members email recipes to be added (docs/recipes-by-email.md), or null when it isn't set up. */
export async function loadRecipeInbox(): Promise<string | null> {
  const sb = await getClient();
  const { data, error } = await sb.from("recipe_inbox").select("address").maybeSingle();
  if (error) throw error;
  return (data as { address: string } | null)?.address ?? null;
}
