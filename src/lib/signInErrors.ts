/**
 * What happened when we asked Supabase to email a sign-in code, worded for the sign-in screen.
 * Kept apart from lib/supabase so it can be tested without a Supabase client.
 */
export type SendOutcome =
  /** The code is on its way. */
  | "sent"
  /** The email isn't on the members list (the database refuses the account). */
  | "not-invited"
  /** Too many sign-in emails in a short time. */
  | "rate-limited"
  /** Supabase's email sender gave up after about 10 seconds; no code was sent and no account was saved. */
  | "timed-out"
  /** Supabase refused to email this address or the email couldn't be handed to the sender: usually no custom SMTP sender. */
  | "not-delivered"
  /** The request never reached Supabase (offline, blocked, DNS). */
  | "offline"
  | "error";

/** The parts of a Supabase AuthError we look at (also fits a plain Error). */
export interface SendError {
  message?: string;
  status?: number;
  code?: string;
  name?: string;
}

export function sendOutcome(error: SendError | null | undefined): SendOutcome {
  if (!error) return "sent";
  const message = error.message ?? "";
  const code = error.code ?? "";
  // The check_invited trigger raises "not_invited", which Supabase reports as "Database error saving new user".
  if (/not_invited|database error/i.test(message)) return "not-invited";
  if (error.status === 429 || /^over_.*rate_limit$/.test(code) || /rate limit/i.test(message)) return "rate-limited";
  if (error.status === 504 || code === "request_timeout" || code.startsWith("hook_timeout") || /timeout|timed out|deadline/i.test(message))
    return "timed-out";
  if (code === "email_address_not_authorized" || /error sending .*email|not authorized/i.test(message)) return "not-delivered";
  // supabase-js reports a request that never got an answer as AuthRetryableFetchError with no status (or 0).
  if ((error.name === "AuthRetryableFetchError" && !error.status) || /failed to fetch|network/i.test(message)) return "offline";
  return "error";
}
