import { describe, expect, it } from "vitest";

import { decideSessionCheck } from "./session-check";

describe("decideSessionCheck", () => {
  it("signs out an aal2 manager the database no longer treats as privileged", () => {
    expect(decideSessionCheck({ aal: "aal2", privileged: false })).toBe("sign_out");
  });

  it("lets a privileged aal2 manager through", () => {
    expect(decideSessionCheck({ aal: "aal2", privileged: true })).toBe("ok");
  });

  it("does not sign anyone out when the database could not be asked", () => {
    expect(decideSessionCheck({ aal: "aal2", privileged: null })).toBe("ok");
  });

  it("leaves non-aal2 sessions to the MFA gate", () => {
    expect(decideSessionCheck({ aal: "aal1", privileged: false })).toBe("ok");
    expect(decideSessionCheck({ aal: undefined, privileged: false })).toBe("ok");
    expect(decideSessionCheck({ aal: "AAL2", privileged: false })).toBe("ok");
  });
});
