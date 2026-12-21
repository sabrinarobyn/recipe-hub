import { useRef, useState } from "react";
import { today } from "../lib/dates";
import { emptyUserData, readBackup, saveFile, type Backup } from "../lib/storage";
import { seed, useApp } from "../lib/store";
import { signOut } from "../lib/supabase";
import { LAPTOP, useMedia } from "../lib/useMedia";
import { ConfirmButton, Icon, Modal } from "./ui";
import type { SyncState } from "../lib/store";
import { Button, RoundButton } from "./blocks";
import { InviteBlock, PeopleList, PeopleRow, roleLabel, useMembers } from "./PeopleSection";
import { ProfileBlock, useProfiles } from "./Profiles";

export function bookDot(book: SyncState["book"]): string {
  if (book === "live") return "sync-account";
  if (book === "connecting") return "sync-connecting";
  if (book === "error" || book === "signed-out") return "sync-error";
  return "";
}

/** Trouble saving, in words, for the top of every page. Null when all is well. */
export function saveTrouble(book: SyncState["book"]): string | null {
  if (book === "error") return "Couldn’t reach the shared copy just now. Your changes are kept on this device and will save when it’s back.";
  return null;
}

type View = "you" | "people" | "costs";

/**
 * You and settings, one full page: your name and photo, People (admins), where things are saved,
 * keeping and bringing back a copy, how costs work, sign out, and starting over.
 */
export function SettingsModal({
  onClose,
  notify,
}: {
  onClose: () => void;
  notify: (m: string) => void;
}) {
  const { data, sync, actions, photos, canEditBook, account } = useApp();
  const photoCount = Object.keys(photos).length;
  const fileRef = useRef<HTMLInputElement>(null);
  const recipeCount = Object.keys(data.recipeEdits).length;
  const productCount = Object.keys(data.productEdits).length;

  const backup = async () => {
    const ok = await saveFile(`recipe-hub-backup-${today()}.json`, JSON.stringify({ ...data, photos }), "application/json");
    if (!ok) notify("Downloads aren't available here.");
  };

  const [pending, setPending] = useState<Backup | null>(null);
  const [busy, setBusy] = useState(false);
  const shared = sync.book === "live";
  const delayedSync = (shared || sync.book === "error") && sync.personal === "browser";
  const canRestoreBook = canEditBook && (shared || sync.book === "local");

  const selectBackup = async (file: File) => {
    setBusy(true);
    setPending(null);
    try {
      const next = readBackup(JSON.parse(await file.text()));
      if (!next) throw new Error();
      // Validate even the image bytes before offering either restore action.
      for (const url of Object.values(next.photos ?? {})) {
        const bytes = Uint8Array.from(atob(url.split(",")[1]), (c) => c.charCodeAt(0));
        const image = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
        image.close();
      }
      setPending(next);
    } catch {
      notify("Invalid Recipe Hub backup. Nothing was changed.");
    } finally {
      setBusy(false);
    }
  };

  const restorePersonal = async () => {
    if (!pending || busy) return;
    setBusy(true);
    try {
      await actions.restorePersonal(pending.personal);
      notify(delayedSync ? "Restored in this browser. Changes will merge when you reconnect." : "Restored your personal data");
      onClose();
    } catch {
      notify("Couldn’t restore your personal data. Check your connection or browser storage and try again.");
    } finally {
      setBusy(false);
    }
  };

  const restoreBook = async () => {
    if (!pending || busy || !canRestoreBook) return;
    setBusy(true);
    try {
      await actions.restoreBook(pending.book, pending.photos);
      notify("Restored the recipe book");
      onClose();
    } catch {
      notify(shared
        ? "Couldn’t finish restoring the recipe book. Check your connection and try again."
        : "Couldn’t finish restoring the recipe book. Check browser storage and try again.");
    } finally {
      setBusy(false);
    }
  };

  const wide = useMedia(LAPTOP);
  const profiles = useProfiles();
  const [view, setView] = useState<View>("you");
  const admin = account?.role === "admin";
  const { members, refresh } = useMembers(account, notify);
  const close = () => {
    if (busy) return;
    if (view !== "you") setView("you");
    else onClose();
  };
  const name = profiles.me?.displayName;
  const title = view === "people" ? "Who’s cooking?" : view === "costs" ? "How costs work" : profiles.enabled ? `Hi, ${name || "there"}` : "You and settings";

  const savedTitle =
    sync.book === "live" ? "Everything is saved"
    : sync.book === "local" ? "Saved on this device"
    : sync.book === "connecting" ? "Connecting…"
    : sync.book === "signed-out" ? "Sign in to see the latest"
    : "Not saved to the shared copy yet";
  const savedText =
    sync.book === "live" && sync.personal === "account"
      ? canEditBook
        ? "Recipes and prices are shared. Your week, list and pantry are only yours."
        : "Recipes and prices are shared with you and kept up to date. Only people who can edit change them. Your week, list and pantry are only yours."
      : null;

  const savedBlock = (
    <section className="cb-block cb-sky you-saved" aria-labelledby="you-saved-title">
      <h2 className="cb-block-title" id="you-saved-title">
        {savedTitle}
      </h2>
      {savedText ? (
        <p>{savedText}</p>
      ) : (
        <>
          <p>
            <strong>Recipes, prices and photos </strong>
            {sync.book === "live" &&
              (account
                ? canEditBook
                  ? "are shared. Everyone who's invited sees your changes within seconds."
                  : "are shared with you and kept up to date. Only people who can edit change them."
                : canEditBook
                  ? "are shared. Everyone you share this page with sees your changes within seconds."
                  : "are shared by the owner and kept up to date for you. Only the owner can change them.")}
            {sync.book === "local" && "are saved in this browser on this device."}
            {sync.book === "connecting" && "are connecting…"}
            {sync.book === "signed-out" && "are the original spreadsheet until you sign in to Claude to see the owner's latest."}
            {sync.book === "error" && "couldn't reach the shared copy just now. Changes are kept in this browser."}
          </p>
          <p>
            <strong>Your week, list and pantry </strong>
            {sync.personal === "account"
              ? `are only yours, saved to your ${account ? "Recipe Hub" : "Claude"} account so they follow you between devices.`
              : "are only yours, saved in this browser. Keep a copy to move them to another device."}
          </p>
        </>
      )}
      <div className="you-copy-row">
        <span>
          <strong>Keep a copy</strong>
          <span>Saves one file to this device</span>
        </span>
        <Button kind="in-block" onClick={backup}>
          Download
        </Button>
      </div>
      <div className="you-copy-row">
        <span>
          <strong>Bring back a copy</strong>
          <span>Choose what to replace first</span>
        </span>
        <Button kind="in-block" disabled={busy} onClick={() => fileRef.current?.click()}>
          Choose file
        </Button>
        <input
          ref={fileRef}
          id="backup-file"
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) selectBackup(f);
            e.target.value = "";
          }}
        />
      </div>
      {busy && <p role="status">Reading your copy…</p>}
      {pending && !busy && (
        <div className="you-restore">
          <p>
            Replace your week, lists, pantry and settings{" "}
            {sync.personal === "account" ? "across your devices" : delayedSync ? "in this browser and merge the changes into your account when you reconnect" : "in this browser only"}. Recipes, prices and photos stay as they are.
          </p>
          <button type="button" className="cb-btn cb-btn-in-block" disabled={sync.book === "connecting"} onClick={restorePersonal}>
            Restore my personal data
          </button>
          {canRestoreBook && (
            <>
              <p>
                Replace recipes, prices and categories{pending.photos ? " and all recipe photos" : ""}.
                {shared && " Everyone who uses this shared book will see the changes."} Personal data stays as it is.
              </p>
              <ConfirmButton
                className="cb-btn cb-btn-in-block"
                confirmLabel={shared ? "Tap again to replace the book for everyone" : "Tap again to replace the recipe book"}
                onConfirm={restoreBook}
              >
                {shared ? "Restore shared recipe book" : "Restore recipe book"}
              </ConfirmButton>
            </>
          )}
          <button type="button" className="cb-btn cb-btn-quiet" onClick={() => setPending(null)}>
            Cancel
          </button>
        </div>
      )}
      <p className="you-tally">
        You've changed {productCount} product{productCount === 1 ? "" : "s"} and {recipeCount} recipe{recipeCount === 1 ? "" : "s"}, added {photoCount} photo
        {photoCount === 1 ? "" : "s"}, and planned {data.plan.length} meal{data.plan.length === 1 ? "" : "s"}.
      </p>
    </section>
  );

  const costsBlock = (
    <section className="cb-block cb-sand you-costs" aria-labelledby="you-costs-title">
      <div className="you-costs-head">
        <h2 className="cb-block-title" id="you-costs-title">
          How costs work
        </h2>
        <Button kind="in-block" onClick={() => setView("costs")}>
          Read
        </Button>
      </div>
      <p>What we count, what we leave out and where prices come from.</p>
    </section>
  );

  const eraseBlock = (
    <div className="you-erase" hidden={busy}>
      <ConfirmButton
        className="cb-delete"
        confirmLabel="Tap again to erase everything"
        onConfirm={() => {
          actions.replaceAll(emptyUserData());
          actions.replacePhotos({}).catch(() => {});
          notify(canEditBook ? "Back to the original spreadsheet" : "Cleared your plans and lists");
          onClose();
        }}
      >
        <Icon name="trash" size={18} /> Start over and erase everything
      </ConfirmButton>
      <p className="you-erase-hint">
        {canEditBook
          ? `Puts every recipe and price back to the original spreadsheet, removes the photos, and empties your week and lists. ${account ? "Everyone who's invited sees the reset." : "If you've shared this page, everyone sees the reset."}`
          : "Empties your week and lists. The recipes and prices stay as they are."}
      </p>
    </div>
  );

  const signOutButton = account && (
    <Button kind="second" className="you-signout" onClick={() => signOut()}>
      Sign out
    </Button>
  );
  const accountLine = account && (
    <p className="you-account">
      Signed in as {account.email}. {roleLabel(account.role)}.
    </p>
  );

  let content;
  if (view === "costs") {
    content = (
      <>
        <section className="cb-block cb-sand">
          <dl className="notes-list">
            {seed.notes.map((n) => (
              <div key={n.label}>
                <dt>{n.label}</dt>
                <dd>{n.text}</dd>
              </div>
            ))}
          </dl>
        </section>
        {seed.excluded.length > 0 && (
          <section className="cb-block cb-sky">
            <h2 className="cb-block-title">Posts left out of the spreadsheet</h2>
            <ul className="excluded-list">
              {seed.excluded.map((x) => (
                <li key={x.name}>
                  {x.link ? (
                    <a href={x.link} target="_blank" rel="noreferrer">
                      {x.name}
                    </a>
                  ) : (
                    x.name
                  )}
                  <span> · {x.reason}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </>
    );
  } else if (view === "people" && account && admin) {
    content = (
      <>
        <PeopleList account={account} members={members} refresh={refresh} notify={notify} />
        <InviteBlock refresh={refresh} notify={notify} />
      </>
    );
  } else if (wide) {
    content = (
      <div className="you-grid">
        <div className="you-col">
          {profiles.enabled && <ProfileBlock notify={notify} />}
          {costsBlock}
          {accountLine}
        </div>
        <div className="you-col">
          {account && admin && <PeopleList account={account} members={members} refresh={refresh} notify={notify} />}
          {savedBlock}
        </div>
        {account && admin && (
          <div className="you-col">
            <InviteBlock refresh={refresh} notify={notify} />
          </div>
        )}
      </div>
    );
  } else {
    content = (
      <>
        {profiles.enabled && <ProfileBlock notify={notify} />}
        {account && admin && <PeopleRow members={members} onOpen={() => setView("people")} />}
        {savedBlock}
        {costsBlock}
        {accountLine}
        {signOutButton}
      </>
    );
  }

  return (
    <Modal title={title} onClose={close} className="pm-page you-page" labelledBy="you-title">
      <div className="you-head">
        <RoundButton icon="back" label={view === "you" ? "Back" : "Back to You and settings"} onClick={close} />
        <h1 className="pm-title" id="you-title">
          {title}
        </h1>
        {wide && view === "you" && signOutButton}
      </div>
      {content}
      {view === "you" && eraseBlock}
    </Modal>
  );
}
