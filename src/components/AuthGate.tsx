import { createContext, useContext, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { BrandMark } from "./Brand";
import basil from "../assets/illustrations/ingredient-basil.svg";
import carrot from "../assets/illustrations/ingredient-carrot.svg";
import chicken from "../assets/illustrations/ingredient-chicken.svg";
import dishCarrotBowl from "../assets/illustrations/dish-carrotbowl.svg";
import dishSoup from "../assets/illustrations/dish-soup.svg";
import dishSpaghetti from "../assets/illustrations/dish-spaghetti.svg";
import lemon from "../assets/illustrations/ingredient-lemon.svg";
import mushroom from "../assets/illustrations/ingredient-mushroom.svg";
import tomato from "../assets/illustrations/ingredient-tomato.svg";
import { currentAccount, onAuthChange, sendSignInLink, signOut, supabaseConfigured, verifySignInCode, type Account } from "../lib/supabase";
import { sendOutcome, type SendOutcome } from "../lib/signInErrors";

const AccountCtx = createContext<Account | null>(null);

/** The signed-in Supabase account, or null when the app runs without accounts. */
export function useAccount(): Account | null {
  return useContext(AccountCtx);
}

type State = { kind: "loading" } | { kind: "signed-out" } | { kind: "removed"; account: Account } | { kind: "error" } | { kind: "in"; account: Account };

/**
 * With Supabase configured, shows the sign-in screen until an invited person is
 * signed in, then renders the app for that account. Without it, renders the app as before.
 */
export function AuthGate({ children }: { children: (account: Account | null) => ReactNode }) {
  const [state, setState] = useState<State>(supabaseConfigured ? { kind: "loading" } : { kind: "in", account: null as never });

  useEffect(() => {
    if (!supabaseConfigured) return;
    let cancelled = false;
    let unsub = () => {};
    let generation = 0;
    const check = async (userId?: string | null) => {
      const request = ++generation;
      if (userId === null) return setState({ kind: "signed-out" });
      if (userId) {
        // A repeated SIGNED_IN for this session must not tear down open drafts.
        setState((s) => s.kind === "in" && s.account.userId === userId ? s : { kind: "loading" });
      }
      try {
        const account = await currentAccount();
        if (cancelled || request !== generation) return;
        if (!account || (userId && account.userId !== userId)) return setState({ kind: "signed-out" });
        if (!account.role) return setState({ kind: "removed", account });
        setState((s) => (s.kind === "in" && s.account?.userId === account.userId && s.account.role === account.role ? s : { kind: "in", account }));
      } catch {
        if (!cancelled && request === generation) setState({ kind: "error" });
      }
    };
    check();
    onAuthChange(check).then((u) => (cancelled ? u() : (unsub = u)));
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  if (!supabaseConfigured) return <>{children(null)}</>;
  if (state.kind === "loading") return <Splash>Opening your recipe book…</Splash>;
  if (state.kind === "signed-out") return <SignIn />;
  if (state.kind === "error")
    return (
      <Splash>
        Couldn't reach Recipe Hub just now. Check your connection and{" "}
        <button className="btn-link" onClick={() => location.reload()}>
          try again
        </button>
        .
      </Splash>
    );
  if (state.kind === "removed")
    return (
      <Splash>
        <strong>{state.account.email}</strong> isn't on the Recipe Hub invite list any more. Ask the person who shared it with you to add you
        again.
        <div className="btn-row center">
          <button className="btn" onClick={() => signOut()}>
            Sign out
          </button>
        </div>
      </Splash>
    );
  return (
    <AccountCtx.Provider value={state.account}>
      <div key={state.account.userId}>{children(state.account)}</div>
    </AccountCtx.Provider>
  );
}

function Splash({ children }: { children: ReactNode }) {
  return (
    <main className="auth-page">
      <div className="auth-card">
        <BrandMark size={64} />
        <h1 className="auth-title">Recipe Hub</h1>
        <div className="auth-text">{children}</div>
      </div>
    </main>
  );
}

/** The sign-in grid: dishes are round, ingredients sit on colour blocks; no two neighbours share a colour. */
const TILES: { src: string; bg: string; dish?: boolean }[] = [
  { src: dishSpaghetti, bg: "transparent", dish: true },
  { src: tomato, bg: "var(--lime)" },
  { src: carrot, bg: "var(--sky)" },
  { src: lemon, bg: "var(--olive)" },
  { src: dishCarrotBowl, bg: "transparent", dish: true },
  { src: basil, bg: "var(--pink)" },
  { src: mushroom, bg: "var(--sky)" },
  { src: chicken, bg: "var(--lime)" },
  { src: dishSoup, bg: "transparent", dish: true },
];

function SignIn() {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | SendOutcome>("idle");

  const send = async () => {
    if (!email.includes("@")) return;
    setStatus("sending");
    setStatus(await sendSignInLink(email).catch((e: unknown) => sendOutcome(e instanceof Error ? e : { message: String(e) })));
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void send();
  };

  const [code, setCode] = useState("");
  const [codeStatus, setCodeStatus] = useState<"idle" | "checking" | "wrong" | "error">("idle");

  const check = async (e: FormEvent) => {
    e.preventDefault();
    if (code.replace(/\D/g, "").length < 6) return setCodeStatus("wrong");
    setCodeStatus("checking");
    const result = await verifySignInCode(email, code).catch(() => "error" as const);
    // On success the auth listener in AuthGate opens the app.
    setCodeStatus(result === "ok" ? "idle" : result);
  };

  const resend = async () => {
    setCode("");
    setCodeStatus("idle");
    await send();
  };

  if (status === "sent")
    return (
      <main className="signin signin-code">
        <div className="signin-inner">
          <button
            type="button"
            className="signin-back"
            aria-label="Use a different email"
            onClick={() => (setStatus("idle"), setCode(""), setCodeStatus("idle"))}
          >
            <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
              <path d="M19 12H5m6-6-6 6 6 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <h1 className="signin-title">Check your email</h1>
          <p className="signin-lead" role="status">
            We sent a 6-digit code to <span className="signin-email">{email.trim()}</span>.
          </p>
          <form className="signin-card" onSubmit={check}>
            <label className="signin-label" htmlFor="auth-code">
              Your code
            </label>
            <input
              id="auth-code"
              className="signin-input signin-code-input"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9 ]*"
              maxLength={12}
              required
              autoFocus
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                setCodeStatus("idle");
              }}
              placeholder="000000"
              aria-describedby="auth-code-help"
            />
            <button className="signin-button" type="submit" disabled={codeStatus === "checking"}>
              {codeStatus === "checking" ? "Checking…" : "Sign in"}
            </button>
            {codeStatus === "wrong" && (
              <p className="signin-error" role="alert">
                That code is wrong or has expired. Check the latest email, or send a new code.
              </p>
            )}
            {codeStatus === "error" && (
              <p className="signin-error" role="alert">
                Couldn't check the code. Check your connection and try again.
              </p>
            )}
          </form>
          <div className="signin-again">
              <p id="auth-code-help">Nothing there? Check your spam folder. The email also has a link you can tap instead.</p>
              <button type="button" className="signin-pill" onClick={resend}>
                Send again
              </button>
          </div>
        </div>
        <img className="signin-dish" src={dishCarrotBowl} alt="" />
        <img className="signin-herb" src={basil} alt="" />
      </main>
    );

  return (
    <main className="signin">
      <div className="signin-inner">
        <div className="signin-tiles" aria-hidden="true">
          {TILES.map((t, i) => (
            <div key={i} className={`signin-tile${t.dish ? " is-dish" : ""}`} style={{ background: t.bg }}>
              <img src={t.src} alt="" />
            </div>
          ))}
        </div>
        <h1 className="signin-title signin-title-big">What’s for dinner this week?</h1>
        <p className="signin-lead">Sign in with your email. There’s no password to remember. Recipe Hub is invite only.</p>
        <form className="signin-form" onSubmit={submit}>
          <label className="signin-label" htmlFor="auth-email">
            Email address
          </label>
          <input
            id="auth-email"
            className="signin-input"
            type="email"
            autoComplete="email"
            inputMode="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
          />
          <button className="signin-button" type="submit" disabled={status === "sending"}>
            {status === "sending" ? "Sending…" : "Email me a code"}
          </button>
          {status === "not-invited" && (
            <p className="signin-error" role="alert">
              That email isn't on the invite list yet. Ask the person who shared Recipe Hub with you to add it.
            </p>
          )}
          {status === "rate-limited" && (
            <p className="signin-error" role="alert">
              Too many sign-in emails just now. Please wait a few minutes and try again.
            </p>
          )}
          {status === "timed-out" && (
            <p className="signin-error" role="alert">
              Our email sender took too long to answer, so no code was sent. Wait a minute, then <SendAgain onClick={send} />.
            </p>
          )}
          {status === "not-delivered" && (
            <p className="signin-error" role="alert">
              We couldn't email a code to that address just now. Please try again later, and if it keeps happening let the person who shared
              Recipe Hub with you know.
            </p>
          )}
          {status === "offline" && (
            <p className="signin-error" role="alert">
              Couldn't reach Recipe Hub. Check your connection and <SendAgain onClick={send} />.
            </p>
          )}
          {status === "error" && (
            <p className="signin-error" role="alert">
              Something went wrong sending the code. Please <SendAgain onClick={send} />.
            </p>
          )}
        </form>
      </div>
    </main>
  );
}

function SendAgain({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="btn-link" onClick={onClick}>
      try again
    </button>
  );
}
