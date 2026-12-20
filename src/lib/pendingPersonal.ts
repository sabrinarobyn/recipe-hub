import { pendingStorage, type PendingEdit } from "./pendingStorage";
import { mergePersonal, withoutRemovedMeals } from "./personal";
import { stableStringify, type MemberKey, type Personal } from "./storage";

// An earlier addition can still reach the account after the reload.
// Replay in submission order and retain the deletion until acknowledged.
function replay(remote: Personal, changes: PendingEdit[]) {
  const removed = new Set<string>();
  let data = remote;
  for (const edit of changes) {
    let before = edit.before;
    for (const id of edit.removed) removed.add(id);
    for (const next of [...edit.sent, edit.local]) {
      const kept = new Set(next.plan.map((meal) => meal.id));
      for (const meal of before.plan) if (!kept.has(meal.id)) removed.add(meal.id);
      for (const id of kept) removed.delete(id);
      data = mergePersonal(before, next, data);
      before = next;
    }
  }
  return { data: withoutRemovedMeals(data, removed), removed };
}

export function pendingPersonal(identity: MemberKey, connecting: boolean) {
  const storage = pendingStorage(identity, connecting);
  const sent: Personal[] = [];
  let removed = new Set<string>();
  const recoveredAdds = new Set<string>();

  function reset() {
    removed.clear();
    recoveredAdds.clear();
    sent.length = 0;
  }

  function remember(before: Personal, local: Personal) {
    // A recovered addition may still be absent from the account baseline.
    // Capture its removal even when both remote and local Plans are empty.
    const kept = new Set(local.plan.map((meal) => meal.id));
    for (const id of recoveredAdds) if (!kept.has(id)) removed.add(id);
    for (const id of kept) removed.delete(id);
    return storage.write({ before, local, sent, removed: [...removed], at: Date.now() });
  }

  return {
    identify: storage.identify,
    connect: storage.connect,
    beginReplacement: storage.beginReplacement,
    retired: storage.retired,
    remember,
    recover(remote: Personal) {
      const result = replay(remote, storage.readOthers());
      removed = result.removed;
      const existing = new Set(remote.plan.map((meal) => meal.id));
      for (const meal of result.data.plan) if (!existing.has(meal.id)) recoveredAdds.add(meal.id);
      return result.data;
    },
    sending(local: Personal) {
      sent.push(local);
      return [...removed].filter((id) => !local.plan.some((m) => m.id === id));
    },
    restore(before: Personal, local: Personal, save: () => boolean) {
      if (!storage.replace({ before, local, sent: [], removed: [], at: Date.now() }, save)) return false;
      reset();
      return true;
    },
    clear() {
      reset();
      storage.clear();
    },
    acknowledge(saved: Personal) {
      sent.splice(0, sent.indexOf(saved) + 1);
      const edit = storage.current();
      if (edit && (sent.length || stableStringify(edit.local) !== stableStringify(saved))) {
        remember(saved, edit.local);
      } else {
        reset();
        storage.clear();
      }
    },
  };
}
