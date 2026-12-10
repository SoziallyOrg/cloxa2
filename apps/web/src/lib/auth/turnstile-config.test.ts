import { describe, expect, it } from "vitest";

import { turnstileAllowedOn, turnstileEnabled } from "./turnstile-config";

describe("turnstile config", () => {
  it("is on only with both keys", () => {
    expect(turnstileEnabled({ siteKey: "a", secretKey: "b" })).toBe(true);
    expect(turnstileEnabled({ siteKey: "a", secretKey: undefined })).toBe(false);
    expect(turnstileEnabled({ siteKey: " ", secretKey: "b" })).toBe(false);
  });

  it("is allowed only on the pilot request form, never on login pages", () => {
    expect(turnstileAllowedOn("/aanvragen")).toBe(true);
    for (const path of [
      "/login",
      "/login/code",
      "/auth/confirm",
      "/app",
      "/manage",
      "/",
    ]) {
      expect(turnstileAllowedOn(path)).toBe(false);
    }
  });
});
