import { useCallback, useEffect, useState } from "react";
import { bookDot } from "./components/SettingsModal";
import { BrandMark } from "./components/Brand";
import { StorePicker } from "./components/StorePicker";
import { Icon, useToast } from "./components/ui";
import { RecipesView } from "./components/RecipesView";
import { PlanView } from "./components/PlanView";
import { ShoppingListView } from "./components/ShoppingListView";
import { PricesView } from "./components/PricesView";
import { PantryView } from "./components/PantryView";
import { RecipeDetail } from "./components/RecipeDetail";
import { RecipeEditor } from "./components/RecipeEditor";
import { PlanMeal, type PlanRequest } from "./components/PlanMeal";
import { CookPage } from "./components/PantrySuggestions";
import { SettingsModal } from "./components/SettingsModal";
import { Avatar, NamePrompt, ProfileModal, useProfiles } from "./components/Profiles";
import { addDays, today, weekStart } from "./lib/dates";
import { useApp } from "./lib/store";
import type { Recipe, Slot } from "./types";

const TABS = [
  { id: "plan", label: "Week", icon: "calendar" },
  { id: "recipes", label: "Recipes", icon: "book" },
  { id: "list", label: "Shopping", icon: "cart" },
  { id: "prices", label: "Prices", icon: "tag" },
] as const;
/** Pantry has no tab of its own: it is the second view of Shopping, at #pantry. */
type Tab = (typeof TABS)[number]["id"] | "pantry";

function tabFromHash(): Tab {
  const h = location.hash.replace("#", "");
  if (h === "pantry") return "pantry";
  return (TABS.find((t) => t.id === h)?.id ?? "recipes") as Tab;
}

/** Which tab a page belongs to, for marking the tab bar. */
const tabOf = (t: Tab) => (t === "pantry" ? "list" : t);

export type Open = {
  recipe: (id: string) => void;
  editRecipe: (recipe: Recipe | "new") => void;
  /** Open Plan a meal to add one. With no recipe, it starts with the recipe list. */
  addToPlan: (recipeId?: string | null, date?: string, batches?: number, slot?: Slot, replaces?: string) => void;
  /** Open Plan a meal to change a meal already on the week. */
  changeMeal: (entryId: string) => void;
  /** Open Cook with what you've got. */
  cook: () => void;
  notify: (msg: string) => void;
  goTo: (tab: Tab) => void;
};

export default function App() {
  const { data, identifying, sync, canEditBook, setNotifier } = useApp();
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const [week, setWeek] = useState(() => weekStart(today()));
  const [detailId, setDetailId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Recipe | "new" | null>(null);
  const [planning, setPlanning] = useState<PlanRequest | null>(null);
  const [cooking, setCooking] = useState(false);
  const [settings, setSettings] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const profiles = useProfiles();
  const [toast, notify] = useToast();

  useEffect(() => setNotifier(notify), [setNotifier, notify]);

  useEffect(() => {
    const onHash = () => setTab(tabFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const goTo = useCallback((t: Tab) => {
    setTab(t);
    try {
      history.replaceState(history.state, "", `#${t}`);
    } catch {
      /* sandboxed frames may refuse */
    }
    window.scrollTo({ top: 0 });
  }, []);

  const open: Open = {
    recipe: setDetailId,
    editRecipe: (r) => {
      setDetailId(null);
      setEditing(r);
    },
    addToPlan: (recipeId, date, batches, slot, replaces) =>
      setPlanning({ kind: "add", recipeId: recipeId ?? undefined, date, batches, slot, replaces }),
    changeMeal: (entryId) => setPlanning({ kind: "change", entryId }),
    cook: () => setCooking(true),
    notify,
    goTo,
  };

  if (identifying) return <main role="status">{sync.book === "error"
    ? "Couldn’t check your account. Reload to try again."
    : "Checking your account…"}</main>;

  const weekCount = data.plan.filter((e) => e.date >= week && e.date <= addDays(week, 6)).length;

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href="#recipes" onClick={(e) => (e.preventDefault(), goTo("recipes"))}>
            <BrandMark size={44} />
            <span className="brand-text">
              <span className="brand-name">Recipe Hub</span>
              <span className="brand-sub">good food for everyday</span>
            </span>
          </a>
          <nav className="tabs" aria-label="Sections">
            {TABS.map((t) => (
              <button
                key={t.id}
                className={`tab${tabOf(tab) === t.id ? " active" : ""}`}
                aria-current={tabOf(tab) === t.id ? "page" : undefined}
                onClick={() => goTo(t.id)}
              >
                <Icon name={t.icon} />
                <span>{t.label}</span>
                {t.id === "plan" && weekCount > 0 && <span className="tab-count">{weekCount}</span>}
              </button>
            ))}
          </nav>
          <StorePicker compact />
          {profiles.enabled && (
            <button className="icon-btn profile-btn" onClick={() => setProfileOpen(true)} aria-label="Your profile">
              <Avatar profile={profiles.me} size={30} />
            </button>
          )}
          <button className="icon-btn settings-btn" onClick={() => setSettings(true)} aria-label="Settings and backup">
            <Icon name="settings" />
            <span className={`sync-dot ${bookDot(sync.book)}`} aria-hidden="true" />
          </button>
        </div>
      </header>

      <main className="main">
        {sync.book === "signed-out" && (
          <p className="banner banner-warn">
            Sign in to Claude to see the latest recipes, prices and photos. Until then you're seeing the original spreadsheet.
          </p>
        )}
        {sync.book === "live" && !canEditBook && (
          <p className="banner">
            This recipe book is shared with you and stays up to date with everyone's changes. Your meal plan and shopping list are
            your own.
          </p>
        )}
        {tab === "recipes" && <RecipesView open={open} />}
        {tab === "plan" && <PlanView open={open} week={week} setWeek={setWeek} />}
        {(tab === "list" || tab === "pantry") && (
          <div className="shop-switch" role="group" aria-label="Shopping">
            <button className="cb-pill" aria-pressed={tab === "list"} onClick={() => goTo("list")}>
              List
            </button>
            <button className="cb-pill" aria-pressed={tab === "pantry"} onClick={() => goTo("pantry")}>
              Pantry
            </button>
          </div>
        )}
        {tab === "list" && <ShoppingListView open={open} week={week} setWeek={setWeek} />}
        {tab === "pantry" && <PantryView open={open} />}
        {tab === "prices" && <PricesView open={open} />}
      </main>

      {cooking && <CookPage open={open} onClose={() => setCooking(false)} />}
      {detailId && <RecipeDetail id={detailId} open={open} onClose={() => setDetailId(null)} />}
      {editing && (
        <RecipeEditor
          recipe={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          notify={notify}
          onSaved={(r) => {
            setEditing(null);
            setDetailId(r.id);
            notify(`Saved ${r.name}`);
          }}
        />
      )}
      {planning && (
        <PlanMeal
          request={planning}
          week={week}
          onClose={() => setPlanning(null)}
          onViewRecipe={(id) => {
            setPlanning(null);
            setDetailId(id);
          }}
          notify={notify}
        />
      )}
      {settings && (
        <SettingsModal
          onClose={() => setSettings(false)}
          notify={notify}
          onEditProfile={() => {
            setSettings(false);
            setProfileOpen(true);
          }}
        />
      )}
      {profileOpen && <ProfileModal onClose={() => setProfileOpen(false)} notify={notify} />}
      <NamePrompt notify={notify} />
      {toast}
    </div>
  );
}

