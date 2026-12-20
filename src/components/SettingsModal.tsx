import { useRef, useState } from "react";
import { today } from "../lib/dates";
import { emptyUserData, readBackup, saveFile, type Backup } from "../lib/storage";
import { seed, useApp } from "../lib/store";
import { ConfirmButton, Icon, Modal } from "./ui";
import type { SyncState } from "../lib/store";
import { AccountSection, PeopleSection } from "./PeopleSection";

export function bookDot(book: SyncState["book"]): string {
  if (book === "live") return "sync-account";
  if (book === "connecting") return "sync-connecting";
  if (book === "error" || book === "signed-out") return "sync-error";
  return "";
}

export function SettingsModal({
  onClose,
  notify,
  onEditProfile,
}: {
  onClose: () => void;
  notify: (m: string) => void;
  onEditProfile?: () => void;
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

  return (
    <Modal title="Settings & backup" onClose={() => { if (!busy) onClose(); }}>
      {account && <AccountSection account={account} onEditProfile={onEditProfile} />}
      {account?.role === "admin" && <PeopleSection account={account} notify={notify} />}
      <section className="settings-block">
        <h3 className="sub-head">Where your changes are saved</h3>
        <p className="sync-line">
          <span className={`sync-dot ${bookDot(sync.book)}`} aria-hidden="true" />
          <span>
            <strong>Recipes, prices &amp; photos: </strong>
            {sync.book === "live" &&
              (account
                ? canEditBook
                  ? "shared. Everyone who's invited sees your changes within seconds."
                  : "shared with you and kept up to date. Only admins and editors can change them."
                : canEditBook
                  ? "shared. Everyone you share this page with sees your changes within seconds."
                  : "shared by the owner and kept up to date for you. Only the owner can change them.")}
            {sync.book === "local" && "saved in this browser on this device."}
            {sync.book === "connecting" && "connecting…"}
            {sync.book === "signed-out" && "sign in to Claude to see the owner's latest recipes and prices. You're seeing the original spreadsheet."}
            {sync.book === "error" && "couldn't reach the shared copy just now. Changes are kept in this browser."}
          </span>
        </p>
        <p className="sync-line">
          <span className={`sync-dot ${sync.personal === "account" ? "sync-account" : ""}`} aria-hidden="true" />
          <span>
            <strong>Your meal plan &amp; shopping list: </strong>
            {sync.personal === "account"
              ? `private to you, saved to your ${account ? "Recipe Hub" : "Claude"} account so they follow you between devices.`
              : "private to you, saved in this browser. Use a backup file to move them to another device."}
          </span>
        </p>
        <p className="hint">
          You've changed {productCount} product{productCount === 1 ? "" : "s"} and {recipeCount} recipe{recipeCount === 1 ? "" : "s"}, added {photoCount} photo{photoCount === 1 ? "" : "s"}, and planned{" "}
          {data.plan.length} meal{data.plan.length === 1 ? "" : "s"}.
        </p>
        <div className="btn-row">
          <button className="btn" onClick={backup}>
            <Icon name="download" /> Download backup
          </button>
          <button className="btn" disabled={busy} onClick={() => fileRef.current?.click()}>
            <Icon name="upload" /> Restore from backup
          </button>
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
        {busy && <p role="status">Processing backup…</p>}
        {pending && !busy && (
          <div>
            <p className="hint">Replace your plans, shopping lists, pantry and settings {sync.personal === "account" ? "across your devices" : delayedSync ? "in this browser and merge the changes into your account when you reconnect" : "in this browser only"}. Recipes, prices and photos stay as they are.</p>
            <button className="btn" disabled={sync.book === "connecting"} onClick={restorePersonal}>
              Restore my personal data
            </button>
            {canRestoreBook && (
              <>
                <p className="hint">
                  Replace recipes, prices and categories{pending.photos ? " and all recipe photos" : ""}.
                  {shared && " Everyone who uses this shared book will see the changes."} Personal data stays as it is.
                </p>
                <ConfirmButton confirmLabel={shared ? "Tap again to replace the book for everyone" : "Tap again to replace the recipe book"} onConfirm={restoreBook}>
                  {shared ? "Restore shared recipe book" : "Restore recipe book"}
                </ConfirmButton>
              </>
            )}
            <button className="btn-link" onClick={() => setPending(null)}>Cancel</button>
          </div>
        )}
      </section>

      <section className="settings-block" hidden={busy}>
        <h3 className="sub-head">Start over</h3>
        <p className="hint">
          {canEditBook
            ? `Puts every recipe and price back to the original spreadsheet, removes the photos, and empties your plans and lists. ${account ? "Everyone who's invited sees the reset." : "If you've shared this page, everyone sees the reset."}`
            : "Empties your meal plans and shopping lists. The owner's recipes and prices stay as they are."}
        </p>
        <ConfirmButton
          confirmLabel="Tap again to erase everything"
          onConfirm={() => {
            actions.replaceAll(emptyUserData());
            actions.replacePhotos({}).catch(() => {});
            notify(canEditBook ? "Back to the original spreadsheet" : "Cleared your plans and lists");
            onClose();
          }}
        >
          Reset everything
        </ConfirmButton>
      </section>

      <section className="settings-block">
        <h3 className="sub-head">How the costs work</h3>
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
        <section className="settings-block">
          <h3 className="sub-head">Posts left out of the spreadsheet</h3>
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
                <span className="muted"> · {x.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Modal>
  );
}
