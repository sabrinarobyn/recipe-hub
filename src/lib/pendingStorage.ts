import { uid } from "./format";
import { normalize, pickPersonal, type MemberKey, type Personal } from "./storage";

export interface PendingEdit {
  before: Personal;
  local: Personal;
  sent: Personal[];
  removed: string[];
  at: number;
}

// Decode independently so a damaged page cannot block other pages' edits.
function decode(raw: string | null): PendingEdit | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    const before = normalize(value?.before);
    const local = normalize(value?.local);
    if (!before || !local || !Number.isFinite(value.at)) return null;
    const sent: Personal[] = [];
    for (const snapshot of value.sent ?? []) {
      const data = normalize(snapshot);
      if (!data) return null;
      sent.push(pickPersonal(data));
    }
    const removed = Array.isArray(value.removed) ? value.removed.filter((id: unknown) => typeof id === "string") : [];
    return { before: pickPersonal(before), local: pickPersonal(local), sent, removed, at: value.at };
  } catch {
    return null;
  }
}

const draftPrefix = "recipe-hub:connecting:";

// Only retire the exact versions we read. Another tab may have edited
// its record during a save or while the user was restoring a backup.
function discard(records: Map<string, string>) {
  for (const [name, raw] of records) {
    if (localStorage.getItem(name) === raw) localStorage.removeItem(name);
  }
  records.clear();
}

export function pendingStorage(member: MemberKey, connecting: boolean) {
  const page = uid();
  const prefix = () => `recipe-hub:pending:${encodeURIComponent(member ?? "")}:`;
  const key = () => prefix() + page;
  let recorded = false;
  const recovered = new Map<string, string>();

  function otherPages() {
    const records = new Map<string, string>();
    if (!member) return records;
    for (const name of Object.keys(localStorage)) {
      if (!name.startsWith(prefix()) || name === key()) continue;
      const raw = localStorage.getItem(name);
      if (raw) records.set(name, raw);
    }
    return records;
  }

  return {
    identify(id: MemberKey) {
      member = id;
    },
    connect(id: MemberKey) {
      member = id;
      if (!connecting) return;
      connecting = false;
      // A draft made before the ID resolved may only be claimed on its
      // original, still running page. Verified drafts already use member keys.
      try {
        const name = draftPrefix + page;
        const raw = localStorage.getItem(name);
        if (id && raw) {
          if (localStorage.getItem(key()) === null) localStorage.setItem(key(), raw);
          localStorage.removeItem(name);
        }
      } catch {
        /* Leave the draft available when storage is blocked. */
      }
    },
    beginReplacement() {
      const previous = otherPages();
      return () => discard(previous);
    },
    readOthers() {
      const changes: PendingEdit[] = [];
      try {
        for (const [name, raw] of otherPages()) {
          const edit = decode(raw);
          if (!edit) continue;
          changes.push(edit);
          recovered.set(name, raw);
        }
      } catch {
        /* Storage unavailable. */
      }
      return changes.sort((a, b) => a.at - b.at);
    },
    retired() {
      // Only a successful write followed by removal signals supersession.
      // Storage being disabled or full must never cancel an account save.
      try {
        return recorded && localStorage.getItem(key()) === null;
      } catch {
        return false;
      }
    },
    current() {
      try {
        return member ? decode(localStorage.getItem(key())) : null;
      } catch {
        return null;
      }
    },
    write(edit: PendingEdit) {
      if (!member && !connecting) return true;
      try {
        const name = member ? key() : draftPrefix + page;
        localStorage.setItem(name, JSON.stringify(edit));
        if (!connecting) {
          recorded = true;
          discard(recovered);
        }
        return true;
      } catch {
        return false;
      }
    },
    replace(edit: PendingEdit, save: () => boolean) {
      if (!member) return save();
      const name = key();
      const previous = localStorage.getItem(name);
      localStorage.setItem(name, JSON.stringify(edit));
      if (!save()) {
        if (previous === null) localStorage.removeItem(name);
        else localStorage.setItem(name, previous);
        return false;
      }
      discard(recovered);
      return true;
    },
    clear() {
      recorded = false;
      if (!member) return;
      try {
        localStorage.removeItem(key());
        discard(recovered);
      } catch {
        /* Storage unavailable. */
      }
    },
  };
}
