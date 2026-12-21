// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import type { Member } from "../lib/supabase";

const members: Member[] = [
  { email: "me@example.com", role: "admin", added_at: "" },
  { email: "thandi@example.com", role: "editor", added_at: "" },
];
const saveMember = vi.fn(async (email: string, role: Member["role"]) => {
  const m = members.find((x) => x.email === email);
  if (m) m.role = role;
  else members.push({ email, role, added_at: "" });
});
vi.mock("../lib/supabase", () => ({
  listMembers: async () => members.map((m) => ({ ...m })),
  saveMember: (email: string, role: Member["role"]) => saveMember(email, role),
  removeMember: vi.fn(),
}));

const { InviteBlock, PeopleList, useMembers } = await import("./PeopleSection");

const account = { email: "me@example.com", role: "admin" as const, userId: "u1" };
const notify = vi.fn();
function People() {
  const { members, refresh } = useMembers(account, notify);
  return (
    <>
      <PeopleList account={account} members={members} refresh={refresh} notify={notify} />
      <InviteBlock refresh={refresh} notify={notify} />
    </>
  );
}

let root: Root;
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});

test("people show their roles in words, and Add them adds an email with the chosen role", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<People />));
  expect(document.querySelector("#pp-count")!.textContent).toBe("2 people can sign in");
  expect(document.body.textContent).toContain("Runs it");
  const select = document.querySelector<HTMLSelectElement>('select[aria-label="What thandi@example.com can do"]')!;
  expect(select.selectedOptions[0].textContent).toBe("Can edit");

  const input = document.querySelector<HTMLInputElement>("#invite-email")!;
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    set.call(input, "Marc@Example.com");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const editRadio = document.querySelector<HTMLInputElement>('input[name="invite-role"][value="editor"]')!;
  await act(async () => editRadio.click());
  const add = [...document.querySelectorAll("button")].find((b) => b.textContent === "Add them")!;
  await act(async () => add.click());

  expect(saveMember).toHaveBeenCalledWith("marc@example.com", "editor");
  expect(document.querySelector("#pp-count")!.textContent).toBe("3 people can sign in");
});
