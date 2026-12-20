import { describe, expect, it } from "vitest";
import { sendOutcome } from "./signInErrors";

describe("sendOutcome", () => {
  it("is sent when there's no error", () => {
    expect(sendOutcome(null)).toBe("sent");
  });
  it("spots emails that aren't on the invite list", () => {
    expect(sendOutcome({ status: 500, code: "unexpected_failure", message: "Database error saving new user" })).toBe("not-invited");
  });
  it("spots rate limits", () => {
    expect(sendOutcome({ status: 429, code: "over_email_send_rate_limit", message: "email rate limit exceeded" })).toBe("rate-limited");
  });
  it("spots the email sender timing out", () => {
    expect(sendOutcome({ status: 504, code: "request_timeout", message: "Processing this request timed out, please retry after a moment." })).toBe("timed-out");
    expect(sendOutcome({ name: "AuthRetryableFetchError", status: 504, message: "{}" })).toBe("timed-out");
  });
  it("spots emails Supabase won't deliver", () => {
    expect(sendOutcome({ status: 400, code: "email_address_not_authorized", message: "Email address not authorized" })).toBe("not-delivered");
    expect(sendOutcome({ status: 500, code: "unexpected_failure", message: "Error sending magic link email" })).toBe("not-delivered");
  });
  it("spots requests that never reached Supabase", () => {
    expect(sendOutcome({ name: "AuthRetryableFetchError", message: "Failed to fetch" })).toBe("offline");
    expect(sendOutcome(new TypeError("Failed to fetch"))).toBe("offline");
  });
  it("falls back to a general error", () => {
    expect(sendOutcome({ status: 500, message: "Something odd" })).toBe("error");
  });
});
