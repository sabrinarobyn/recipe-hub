import { useCallback, useEffect, useState, type FormEvent } from "react";
import { listMembers, removeMember, saveMember, type Account, type Member, type Role } from "../lib/supabase";
import { Avatar, useProfiles } from "./Profiles";
import { Button, Letter } from "./blocks";
import { ConfirmButton, Icon } from "./ui";

/** The roles in plain words: what each person can do. */
export const ROLES: { id: Role; label: string; help: string }[] = [
  { id: "viewer", label: "Can look", help: "Plans their own meals and adds recipes" },
  { id: "editor", label: "Can edit", help: "Also changes recipes, prices and photos" },
  { id: "admin", label: "Runs it", help: "Also invites and removes people" },
];
export const roleLabel = (r: Role | null) => ROLES.find((x) => x.id === r)?.label ?? "Can't sign in";

/** Who can sign in. Only admins can read the list; everyone else gets null. */
export function useMembers(account: Account | null, notify: (m: string) => void) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const admin = account?.role === "admin";
  const refresh = useCallback(
    () =>
      listMembers()
        .then(setMembers)
        .catch(() => notify("Couldn't load the people who can sign in.")),
    [notify],
  );
  useEffect(() => {
    if (admin) refresh();
  }, [admin, refresh]);
  return { members: admin ? members : null, refresh };
}

/** The lime row on You: how many can sign in, a few faces, and a way in. */
export function PeopleRow({ members, onOpen }: { members: Member[] | null; onOpen: () => void }) {
  const n = members?.length;
  return (
    <button type="button" className="cb-block cb-lime you-people-row" onClick={onOpen}>
      <span className="you-people-text">
        <span className="cb-block-title">People</span>
        <span>{n === undefined ? "Loading…" : `${n} can sign in`}</span>
      </span>
      <span className="you-faces" aria-hidden="true">
        {(members ?? []).slice(0, 3).map((m) => (
          <Letter key={m.email} text={m.email} />
        ))}
      </span>
      <Icon name="chevronRight" size={22} />
    </button>
  );
}

/** Admins: who can sign in, and what each can change. */
export function PeopleList({
  account,
  members,
  refresh,
  notify,
}: {
  account: Account;
  members: Member[] | null;
  refresh: () => Promise<void>;
  notify: (m: string) => void;
}) {
  const { me } = useProfiles();
  const change = async (m: Member, next: Role) => {
    try {
      await saveMember(m.email, next);
      await refresh();
    } catch {
      notify("Couldn't change what they can do.");
    }
  };
  const remove = async (m: Member) => {
    try {
      await removeMember(m.email);
      notify(`Removed ${m.email}`);
      await refresh();
    } catch {
      notify("Couldn't remove that person.");
    }
  };

  return (
    <section className="cb-block cb-lime pp-list" aria-labelledby="pp-count">
      <h2 className="cb-block-title" id="pp-count">
        {members === null ? "People who can sign in" : `${members.length} ${members.length === 1 ? "person" : "people"} can sign in`}
      </h2>
      {members === null ? (
        <p>Loading…</p>
      ) : (
        <ul className="pp-people">
          {members.map((m) => {
            const mine = m.email === account.email.toLowerCase();
            return (
              <li key={m.email} className="pp-person">
                {mine ? <Avatar profile={me} size={52} /> : <Letter text={m.email} />}
                <div className="pp-person-text">
                  <strong>{mine ? `${me?.displayName || "You"}, you` : m.email}</strong>
                  {mine && <span>{m.email}</span>}
                  {mine ? (
                    <span className="pp-role-fixed">{roleLabel(m.role)}</span>
                  ) : (
                    <div className="pp-person-actions">
                      <span className="pp-role">
                        <select aria-label={`What ${m.email} can do`} value={m.role} onChange={(e) => change(m, e.target.value as Role)}>
                          {ROLES.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.label}
                            </option>
                          ))}
                        </select>
                        <Icon name="chevronDown" size={16} />
                      </span>
                      <ConfirmButton className="cb-delete pp-remove" confirmLabel="Tap again to remove" ariaLabel={`Remove ${m.email}`} onConfirm={() => remove(m)}>
                        Remove
                      </ConfirmButton>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Admins: add an email to the list. The app sends nothing, so the button says "Add them". */
export function InviteBlock({ refresh, notify }: { refresh: () => Promise<void>; notify: (m: string) => void }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("viewer");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const clean = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return setError("That doesn't look like an email address.");
    setError(null);
    setBusy(true);
    try {
      await saveMember(clean, role);
      setEmail("");
      notify(`Added ${clean}. Send them the link to Recipe Hub; they sign in with that email.`);
      await refresh();
    } catch {
      notify("Couldn't add that person.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="cb-block cb-pink pp-invite" onSubmit={add} noValidate>
      <h2 className="cb-block-title">Invite someone</h2>
      <div className="cb-field">
        <label htmlFor="invite-email">Their email</label>
        <div className="cb-input">
          <input
            id="invite-email"
            type="email"
            placeholder="name@example.com"
            autoComplete="off"
            value={email}
            aria-invalid={error ? true : undefined}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        {error && (
          <p className="cb-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <fieldset className="pp-roles">
        <legend>What can they do?</legend>
        {ROLES.map((r) => (
          <label key={r.id} className="pp-role-card">
            <input type="radio" name="invite-role" value={r.id} checked={role === r.id} onChange={() => setRole(r.id)} />
            <span>
              <strong>{r.label}</strong>
              <span>{r.help}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <Button kind="main" type="submit" disabled={busy}>
        {busy ? "Adding…" : "Add them"}
      </Button>
      <p className="pp-note">Then send them the link to Recipe Hub. They sign in with this email.</p>
    </form>
  );
}
