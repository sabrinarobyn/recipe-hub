import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { drawingFor } from "../lib/drawings";
import { resizePhoto } from "../lib/photos";
import { initials, shouldAskForName, type Profile } from "../lib/profiles";
import { loadProfiles, onProfiles, saveProfile, type Account } from "../lib/supabase";
import { photoError } from "./Photo";
import { Button } from "./blocks";
import { Icon, Modal } from "./ui";

/** Profile photos are only ever shown small. */
const PROFILE_PHOTO_EDGE = 320;

interface ProfilesValue {
  /** Every Member's Profile by user id. Empty when the app runs without accounts. */
  profiles: Record<string, Profile>;
  /** The signed-in Member's own Profile, or undefined until they set one. */
  me: Profile | undefined;
  /** Profiles exist only with accounts (hidden in the single-file offline build). */
  enabled: boolean;
  loaded: boolean;
  /** Saves changes to the signed-in Member's own Profile. */
  saveMine: (changes: Partial<Omit<Profile, "userId">>) => Promise<void>;
}

const ProfilesCtx = createContext<ProfilesValue>({
  profiles: {},
  me: undefined,
  enabled: false,
  loaded: true,
  saveMine: async () => {},
});

export function useProfiles(): ProfilesValue {
  return useContext(ProfilesCtx);
}

/** Loads every Member's Profile and keeps them live. Without an account it provides nothing. */
export function ProfilesProvider({ account, children }: { account: Account | null; children: ReactNode }) {
  const [profiles, setProfiles] = useState<Record<string, Profile>>({});
  const [loaded, setLoaded] = useState(!account);

  useEffect(() => {
    if (!account) return;
    let cancelled = false;
    let unsub = () => {};
    const put = (p: Profile) => setProfiles((all) => ({ ...all, [p.userId]: p }));
    onProfiles(put).then((u) => (cancelled ? u() : (unsub = u)));
    loadProfiles()
      .then((all) => !cancelled && setProfiles((live) => ({ ...all, ...live })))
      .catch(() => {})
      .finally(() => !cancelled && setLoaded(true));
    return () => {
      cancelled = true;
      unsub();
    };
  }, [account]);

  const userId = account?.userId;
  const me = userId ? profiles[userId] : undefined;
  const saveMine = useCallback(
    async (changes: Partial<Omit<Profile, "userId">>) => {
      if (!userId) return;
      const next: Profile = { userId, displayName: null, photo: null, nameAskedAt: null, ...me, ...changes };
      await saveProfile(next);
      setProfiles((all) => ({ ...all, [userId]: next }));
    },
    [userId, me],
  );

  const value = useMemo(() => ({ profiles, me, enabled: Boolean(account), loaded, saveMine }), [profiles, me, account, loaded, saveMine]);
  return <ProfilesCtx.Provider value={value}>{children}</ProfilesCtx.Provider>;
}

/** A Member's Profile photo, or their initials until they set one. */
export function Avatar({ profile, size = 28 }: { profile: Profile | undefined; size?: number }) {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.4) };
  if (profile?.photo) return <img className="avatar" src={profile.photo} alt="" style={style} />;
  return (
    <span className="avatar avatar-initials" style={style} aria-hidden="true">
      {initials(profile?.displayName ?? null)}
    </span>
  );
}

/**
 * Small "photo + name" chip for a Member, e.g. a Recipe's Author or a reviewer.
 * Shows initials until they set a photo, and "A Member" until they set a display name.
 */
export function MemberChip({ userId, size = "small" }: { userId: string; size?: "small" | "large" }) {
  const { profiles } = useProfiles();
  const profile = profiles[userId];
  const name = profile?.displayName || "A Member";
  return (
    <span className={`member-chip member-chip-${size}`}>
      <Avatar profile={profile} size={size === "large" ? 40 : 24} />
      <span className="member-chip-name">{name}</span>
    </span>
  );
}

/**
 * The pink block at the top of You: the signed-in Member's photo (camera, library, drop or paste)
 * and display name. The name saves when they leave the field or press Enter.
 */
export function ProfileBlock({ notify }: { notify: (m: string) => void }) {
  const { me, saveMine } = useProfiles();
  const [name, setName] = useState(me?.displayName ?? "");
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const saved = me?.displayName ?? "";
  // Follow a change from another device while the field isn't being edited.
  useEffect(() => {
    if (document.activeElement?.id !== "profile-name") setName(saved);
  }, [saved]);

  const setPhoto = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      await saveMine({ photo: await resizePhoto(file, PROFILE_PHOTO_EDGE) });
    } catch (e) {
      notify(photoError(e));
    } finally {
      setBusy(false);
    }
  };
  const removePhoto = async () => {
    try {
      await saveMine({ photo: null });
    } catch {
      notify("Couldn't remove your photo. Try again.");
    }
  };
  const saveName = async () => {
    const clean = name.trim();
    if (clean === saved) return;
    try {
      await saveMine({ displayName: clean || null, nameAskedAt: me?.nameAskedAt ?? new Date().toISOString() });
      notify("Saved your name");
    } catch {
      notify("Couldn't save your name. Try again.");
    }
  };
  const fromTransfer = (dt: DataTransfer | null) => [...(dt?.files ?? [])].find((f) => f.type.startsWith("image/"));

  return (
    <section
      className={`cb-block cb-pink you-profile${over ? " is-over" : ""}`}
      aria-label="Your name and photo"
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        setPhoto(fromTransfer(e.dataTransfer));
      }}
      onPaste={(e) => setPhoto(fromTransfer(e.clipboardData))}
    >
      <div className="you-profile-top">
        <Avatar profile={me ? { ...me, displayName: name || me.displayName } : undefined} size={112} />
        <div className="you-profile-side">
          <p>Others see your name and photo on your recipes and reviews, never your email.</p>
          <div className="you-photo-buttons">
            <label className={`cb-btn cb-btn-main you-photo-btn${busy ? " is-disabled" : ""}`}>
              <Icon name="camera" size={18} /> {busy ? "Saving…" : me?.photo ? "Change photo" : "Add a photo"}
              <input
                type="file"
                accept="image/*"
                hidden
                disabled={busy}
                onChange={(e) => {
                  setPhoto(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </label>
            {me?.photo && (
              <button type="button" className="cb-btn cb-btn-quiet" onClick={removePhoto}>
                Remove photo
              </button>
            )}
          </div>
        </div>
      </div>
      <div className="cb-field">
        <label htmlFor="profile-name">Your name</label>
        <div className="cb-input">
          <input
            id="profile-name"
            maxLength={60}
            value={name}
            placeholder="What should everyone call you?"
            onChange={(e) => setName(e.target.value)}
            onBlur={saveName}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            }}
          />
        </div>
      </div>
    </section>
  );
}

/** First visit: asks a Member with no display name for one, once. Skipping counts as asked. */
export function NamePrompt({ notify }: { notify: (m: string) => void }) {
  const { enabled, loaded, me, saveMine } = useProfiles();
  const [name, setName] = useState("");
  const [done, setDone] = useState(false);
  if (!enabled || !loaded || done || !shouldAskForName(me)) return null;

  const answer = async (displayName: string | null) => {
    setDone(true);
    try {
      await saveMine({ displayName, nameAskedAt: new Date().toISOString() });
      if (displayName) notify(`Welcome, ${displayName}!`);
    } catch {
      notify("Couldn't save your name. You can set it later in You and settings.");
    }
  };
  const drawing = drawingFor("butternut-chickpea-curry");

  return (
    <Modal title="What should we call you?" onClose={() => answer(null)} className="pm-page nm-page" labelledBy="nm-title">
      <h1 className="nm-title" id="nm-title">
        What should we call you?
      </h1>
      <p className="nm-lede">Others see this name on your recipes and reviews, instead of your email.</p>
      <form
        className="nm-card"
        onSubmit={(e) => {
          e.preventDefault();
          answer(name.trim() || null);
        }}
      >
        <div className="cb-field">
          <label htmlFor="first-name">Your name</label>
          <div className="cb-input">
            <input id="first-name" maxLength={60} autoFocus autoComplete="given-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
        </div>
        <Button kind="main" type="submit" disabled={!name.trim()}>
          That’s me
        </Button>
        <Button kind="second" onClick={() => answer(null)}>
          Skip for now
        </Button>
      </form>
      {drawing && <img className="nm-drawing" src={drawing} alt="" />}
    </Modal>
  );
}
