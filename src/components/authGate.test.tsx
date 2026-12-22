// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { AuthGate } from "./AuthGate";
import { currentAccount, type Account } from "../lib/supabase";

let change: (id: string | null) => void;
vi.mock("../lib/supabase", () => ({
  supabaseConfigured: true,
  currentAccount: vi.fn(),
  onAuthChange: async (cb: typeof change) => { change = cb; return () => {}; },
}));

test.each([null, "bob"])("ignore delayed account results after switching to %s", async (id) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const alice: Account = { email: "alice@example.test", userId: "alice", role: "viewer" };
  let finish!: () => void;
  vi.mocked(currentAccount).mockReturnValueOnce(new Promise(resolve => { finish = () => resolve(alice); }));
  try {
    await act(async () => root.render(<AuthGate>{a => <span>plan for {a?.userId}</span>}</AuthGate>));
    if (id) vi.mocked(currentAccount).mockResolvedValueOnce({ ...alice, userId: id });
    await act(async () => { change(id); });
    await act(async () => finish());
    expect(document.body.textContent).not.toContain("plan for alice");
    if (id) expect(document.body.textContent).toContain("plan for bob");
  } finally {
    await act(async () => root.unmount());
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  }
});
