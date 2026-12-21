/**
 * Shared building blocks from the design handoff's "Blocks" page. Every page uses
 * these so the same thing looks the same everywhere: one row, one star control,
 * one field, one empty state, one set of buttons.
 */
import { useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";
import { Icon } from "./ui";

type ButtonKind = "main" | "second" | "happy" | "in-block" | "quiet";

/**
 * A button. "main" is the page's one filled navy button; "second" is outlined;
 * "happy" is lime; "in-block" and "quiet" are the small ones inside a block.
 */
export function Button({ kind = "second", className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: ButtonKind }) {
  return <button type="button" {...rest} className={`cb-btn cb-btn-${kind}${className ? ` ${className}` : ""}`} />;
}

/** Round navy button with an icon: add (+) or back (←). Needs a label for screen readers. */
export function RoundButton({ icon, label, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: "plus" | "minus" | "back"; label: string }) {
  return (
    <button type="button" {...rest} className={`cb-round${rest.className ? ` ${rest.className}` : ""}`} aria-label={label} title={label}>
      {icon === "back" ? <BackArrow /> : <Icon name={icon} size={22} />}
    </button>
  );
}

function BackArrow() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <path d="M19 12H5m6-6-6 6 6 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Deleting is quiet and last: red text with a bin. Pair it with a confirm step. */
export function DeleteButton({ children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...rest} className={`cb-delete${rest.className ? ` ${rest.className}` : ""}`}>
      <Icon name="trash" size={18} /> {children}
    </button>
  );
}

/** One choice out of a few, side by side ("Same thing", "Close match", "Not sold"). */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { id: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="cb-segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={o.id === value} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A chip that can be chosen or not. */
export function Chip({ chosen, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { chosen: boolean }) {
  return <button type="button" {...rest} aria-pressed={chosen} className={`cb-pill${rest.className ? ` ${rest.className}` : ""}`} />;
}

/**
 * The one star control. With onChange it's a set of five buttons; tapping the
 * chosen star again clears it. Without, it just shows the rating in stars and words.
 */
export function Stars({ value, onChange, label }: { value: number | null; onChange?: (n: number | null) => void; label: string }) {
  const filled = Math.round(value ?? 0);
  if (!onChange)
    return (
      <span className="cb-stars is-static" role="img" aria-label={value == null ? `${label}: not rated` : `${label}: ${filled} of 5`}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Star key={n} filled={n <= filled} />
        ))}
      </span>
    );
  return (
    <span className="cb-stars" role="group" aria-label={label}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          aria-pressed={n <= filled}
          aria-label={`${n} of 5`}
          onClick={() => onChange(n === filled ? null : n)}
        >
          <Star filled={n <= filled} />
        </button>
      ))}
    </span>
  );
}

function Star({ filled }: { filled: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
      <path
        d="M12 3.2l2.6 5.6 6.1.7-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6-4.5-4.2 6.1-.7z"
        fill={filled ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** A labelled field, with an optional unit inside it and an error right under it. */
export function Field({
  label,
  unit,
  error,
  hint,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & { label: string; unit?: string; error?: string | null; hint?: string }) {
  const id = useId();
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const describedBy = [error ? errorId : null, hint ? hintId : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="cb-field">
      <label htmlFor={id}>{label}</label>
      <div className="cb-input">
        <input id={id} aria-invalid={error ? true : undefined} aria-describedby={describedBy} {...input} />
        {unit && <span className="cb-unit">{unit}</span>}
      </div>
      {hint && (
        <p id={hintId} className="cb-hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="cb-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * The one row: a round picture or letter, a name with at most two facts under it,
 * and a price or control at the end. Ticked rows turn navy.
 */
export function Row({
  picture,
  name,
  facts,
  end,
  ticked,
  onClick,
  label,
}: {
  picture?: ReactNode;
  name: ReactNode;
  /** At most two facts, e.g. "440 kcal, R59 a serving". */
  facts?: ReactNode;
  end?: ReactNode;
  ticked?: boolean;
  onClick?: () => void;
  /** Accessible name when the row is a button and its text isn't enough. */
  label?: string;
}) {
  const body = (
    <>
      {picture !== undefined && <span className="cb-row-pic">{ticked ? <TickCircle /> : picture}</span>}
      <span className="cb-row-text">
        <span className="cb-row-name">{name}</span>
        {facts && <span className="cb-row-facts">{facts}</span>}
      </span>
      {end && <span className="cb-row-end">{end}</span>}
    </>
  );
  const cls = `cb-row${ticked ? " is-ticked" : ""}`;
  return onClick ? (
    <button type="button" className={cls} onClick={onClick} aria-pressed={ticked} aria-label={label}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function TickCircle() {
  return (
    <span className="cb-row-tick">
      <Icon name="check" size={22} />
    </span>
  );
}

/** A letter on a plain circle, for a row with no drawing. */
export function Letter({ text }: { text: string }) {
  return (
    <span className="cb-letter" aria-hidden="true">
      {(text.trim().match(/\p{L}|\p{N}/u)?.[0] ?? "?").toUpperCase()}
    </span>
  );
}

/** Empty state: says what's going on and gives the next step. Never a dead end. */
export function Empty({
  title,
  children,
  picture,
  action,
  colour = "sky",
}: {
  title: string;
  children: ReactNode;
  picture?: ReactNode;
  action?: ReactNode;
  colour?: "sky" | "lime" | "pink" | "sand";
}) {
  return (
    <section className={`cb-block cb-${colour} cb-empty`}>
      <h2 className="cb-block-title">{title}</h2>
      <div className="cb-empty-body">
        {picture && <span className="cb-empty-pic">{picture}</span>}
        <div className="cb-empty-text">
          <p>{children}</p>
          {action}
        </div>
      </div>
    </section>
  );
}
