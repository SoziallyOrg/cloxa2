import { describe, expect, it } from "vitest";

import {
  authErrorCode,
  isAuthRateLimited,
  isEmailSendRateLimited,
} from "./supabase-errors";

describe("Supabase Auth errors", () => {
  it("recognises the rate limits by status or code", () => {
    expect(isAuthRateLimited({ status: 429 })).toBe(true);
    expect(isAuthRateLimited({ code: "over_request_rate_limit" })).toBe(true);
    expect(isAuthRateLimited({ code: "over_email_send_rate_limit", status: 429 })).toBe(
      true,
    );
    expect(isAuthRateLimited({ code: "otp_expired", status: 403 })).toBe(false);
    expect(isAuthRateLimited(null)).toBe(false);
  });

  it("singles out the mail limit", () => {
    expect(isEmailSendRateLimited({ code: "over_email_send_rate_limit" })).toBe(true);
    expect(
      isEmailSendRateLimited({ code: "over_request_rate_limit", status: 429 }),
    ).toBe(false);
  });

  it("logs the code, else the status, never the message", () => {
    expect(authErrorCode({ code: "otp_expired", status: 403 })).toBe("otp_expired");
    expect(authErrorCode({ status: 500 })).toBe("500");
    expect(authErrorCode({ message: "jan@example.be" } as never)).toBe("unknown");
  });
});
