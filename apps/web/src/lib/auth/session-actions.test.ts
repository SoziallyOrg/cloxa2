import { beforeEach, describe, expect, it, vi } from "vitest";

/** "Overal afmelden", and the check of an app code, when Supabase refuses or is away. */

const state = vi.hoisted(() => ({
  signOut: vi.fn(),
  adminSignOut: vi.fn(),
  session: null as { access_token: string } | null,
  challengeAndVerify: vi.fn(),
  cleared: 0,
  attempts: 0,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  RedirectType: { replace: "replace" },
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
}));
vi.mock("@/lib/env.server", () => ({ env: { FLOW_COOKIE_SECRET: "f".repeat(32) } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getSession: async () => ({ data: { session: state.session }, error: null }),
      signOut: state.signOut,
      admin: { signOut: state.adminSignOut },
      mfa: {
        listFactors: async () => ({
          data: { totp: [{ id: "factor", status: "verified" }] },
          error: null,
        }),
        challengeAndVerify: state.challengeAndVerify,
      },
    },
  }),
}));
vi.mock("./context", () => ({
  requirePrivilegedRole: async () => ({
    claims: { userId: "00000000-0000-4000-8000-000000000001" },
  }),
}));
vi.mock("./server-cookies", () => ({
  clearAllCloxaCookies: async () => {
    state.cleared += 1;
  },
  setCloxaCookie: async () => undefined,
}));
vi.mock("./limiter", () => ({
  recordTotpVerify: async () => {
    state.attempts += 1;
    return { kind: "allowed" };
  },
  undoTotpVerify: async () => {
    state.attempts -= 1;
  },
  resetUserAttempts: async () => undefined,
  retryMinutes: () => 1,
}));

const { logout, logoutEverywhere } = await import("./actions/session");
const { verifyTotp } = await import("./actions/mfa");

beforeEach(() => {
  state.session = { access_token: "token" };
  state.signOut.mockReset().mockResolvedValue({ error: null });
  state.adminSignOut.mockReset().mockResolvedValue({ data: null, error: null });
  state.challengeAndVerify.mockReset().mockResolvedValue({ error: null });
  state.cleared = 0;
  state.attempts = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("logoutEverywhere", () => {
  it("ends every session and then this one", async () => {
    await expect(logoutEverywhere()).rejects.toThrow("REDIRECT /login");
    expect(state.adminSignOut).toHaveBeenCalledWith("token", "global");
    expect(state.cleared).toBe(1);
  });

  it.each([
    ["busy", { status: 429, code: "over_request_rate_limit" }],
    ["away", { status: 503, name: "AuthRetryableFetchError" }],
    // `auth.signOut` calls this one a success, while nothing was revoked.
    ["refused", { status: 403, code: "bad_jwt" }],
  ])("says so and stays signed in when Supabase is %s", async (_name, error) => {
    state.adminSignOut.mockResolvedValue({ data: null, error });
    expect(await logoutEverywhere()).toEqual({
      errorKey: "session.logoutEverywhereError",
    });
    expect(state.cleared).toBe(0);
  });

  it("does not claim it worked without a usable session", async () => {
    state.session = null;
    expect(await logoutEverywhere()).toEqual({
      errorKey: "session.logoutEverywhereError",
    });
  });
});

describe("logout", () => {
  it("always signs this browser out", async () => {
    state.signOut.mockResolvedValue({ error: { status: 503 } });
    await expect(logout()).rejects.toThrow("REDIRECT /login");
    expect(state.cleared).toBe(1);
  });
});

describe("verifyTotp", () => {
  const code = () => {
    const form = new FormData();
    form.set("code", "123456");
    return form;
  };

  it("calls a wrong code wrong, and counts it", async () => {
    state.challengeAndVerify.mockResolvedValue({
      error: { status: 422, code: "mfa_verification_failed" },
    });
    expect(await verifyTotp({ error: null }, code())).toEqual({
      error: expect.stringContaining("klopt niet"),
    });
    expect(state.attempts).toBe(1);
  });

  it.each([
    ["a rate limit", { status: 429, code: "over_request_rate_limit" }],
    ["an outage", { status: 0, name: "AuthRetryableFetchError" }],
  ])("does not blame the code or count it after %s", async (_name, error) => {
    state.challengeAndVerify.mockResolvedValue({ error });
    expect(await verifyTotp({ error: null }, code())).toEqual({
      error: expect.stringContaining("even niet controleren"),
    });
    expect(state.attempts).toBe(0);
  });
});
