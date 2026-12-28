import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AttemptResult, LinkAttemptResult } from "./limiter";

/**
 * Server actions and the `/auth/confirm` page with Next, Supabase and the
 * limiter replaced by fakes: what gets verified, sent, set and where the
 * user is redirected.
 */

const state = vi.hoisted(() => ({
  cookies: new Map<string, { value: string; options: Record<string, unknown> }>(),
  afterCallbacks: [] as (() => Promise<void>)[],
  verifyOtp: vi.fn(),
  signInWithOtp: vi.fn(),
  createClient: vi.fn(),
  limiter: {
    otpRequest: { kind: "allowed" } as AttemptResult,
    otpVerify: { kind: "allowed" } as AttemptResult,
    linkVerify: { kind: "allowed" } as LinkAttemptResult,
  },
  linkFailures: 0,
  otpRequests: 0,
  opsReports: [] as [string, unknown][],
  env: {
    FLOW_COOKIE_SECRET: "f".repeat(32),
    AUTH_HASH_PEPPER: "p".repeat(32),
    CLOXA_SITE_URL: "https://cloxa.example",
    CLOXA_PROXY_MODE: { kind: "vercel" },
    TURNSTILE_ENABLED: false,
    TURNSTILE_SITE_KEY: undefined as string | undefined,
    TURNSTILE_SECRET_KEY: undefined as string | undefined,
  },
  production: false,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const cookie = state.cookies.get(name);
      return cookie ? { name, value: cookie.value } : undefined;
    },
    getAll: () => [...state.cookies].map(([name, { value }]) => ({ name, value })),
    set: (name: string, value: string, options: Record<string, unknown>) => {
      state.cookies.set(name, { value, options });
    },
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  RedirectType: { push: "push", replace: "replace" },
  redirect: (url: string, type?: string) => {
    throw new Error(`REDIRECT ${url}${type ? ` ${type}` : ""}`);
  },
}));
vi.mock("next/server", () => ({
  after: (callback: () => Promise<void>) => state.afterCallbacks.push(callback),
}));
vi.mock("@/lib/env.server", () => ({ env: state.env }));
vi.mock("@/lib/monitoring/report", () => ({
  reportOpsFailure: async (kind: string, code: unknown) => {
    state.opsReports.push([kind, code]);
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  requestIsSecure: async () => state.production,
  createClient: state.createClient,
  createOtpSender: () => ({ auth: { signInWithOtp: state.signInWithOtp } }),
}));
vi.mock("./limiter", () => ({
  recordOtpRequest: async () => {
    state.otpRequests += 1;
    return state.limiter.otpRequest;
  },
  recordOtpVerify: async () => state.limiter.otpVerify,
  checkLinkVerify: async () => state.limiter.linkVerify,
  recordLinkFailure: async () => {
    state.linkFailures += 1;
  },
  requestClientIp: async () => "203.0.113.7",
  resetEmailAttempts: async () => undefined,
  retryMinutes: (seconds: number) => Math.ceil(seconds / 60),
}));

const { confirmEmailLink } = await import("./actions/confirm");
const { requestCode, verifyCode } = await import("./actions/login");
const { default: ConfirmLinkPage } = await import("@/app/auth/confirm/page");
const { setCloxaCookie } = await import("./server-cookies");
const { verifyTurnstile } = await import("./turnstile");

const TOKEN = "a".repeat(56);
const INITIAL = { error: null };

function form(entries: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.set(key, value);
  return data;
}

/** Runs an action and returns where it redirected, or its returned state. */
async function outcome(run: () => Promise<unknown>): Promise<unknown> {
  try {
    return await run();
  } catch (error) {
    return (error as Error).message;
  }
}

beforeEach(() => {
  state.cookies.clear();
  state.afterCallbacks.length = 0;
  state.verifyOtp.mockReset().mockResolvedValue({ error: null });
  state.signInWithOtp.mockReset().mockResolvedValue({ error: null });
  state.createClient
    .mockReset()
    .mockResolvedValue({ auth: { verifyOtp: state.verifyOtp } });
  state.limiter.otpRequest = { kind: "allowed" };
  state.limiter.otpVerify = { kind: "allowed" };
  state.limiter.linkVerify = { kind: "allowed" };
  state.linkFailures = 0;
  state.otpRequests = 0;
  state.opsReports = [];
  state.env.TURNSTILE_ENABLED = false;
  state.env.TURNSTILE_SITE_KEY = undefined;
  state.env.TURNSTILE_SECRET_KEY = undefined;
  state.production = false;
  vi.unstubAllGlobals();
});

describe("/auth/confirm", () => {
  it("GET renders a button and verifies nothing", async () => {
    const page = await ConfirmLinkPage({
      searchParams: Promise.resolve({ token_hash: TOKEN, type: "email", next: "/app" }),
    });
    expect(page).toBeTruthy();
    expect(state.createClient).not.toHaveBeenCalled();
    expect(state.verifyOtp).not.toHaveBeenCalled();
  });

  it("GET with a malformed link goes to the login page", async () => {
    await expect(
      ConfirmLinkPage({
        searchParams: Promise.resolve({ token_hash: TOKEN, type: "signup" }),
      }),
    ).rejects.toThrow("REDIRECT /login?fout=link");
  });

  it("POST verifies the token and follows an allowed next", async () => {
    const result = await outcome(() =>
      confirmEmailLink(
        INITIAL,
        form({ token_hash: TOKEN, type: "email", next: "/app" }),
      ),
    );
    expect(state.verifyOtp).toHaveBeenCalledWith({ token_hash: TOKEN, type: "email" });
    // A used link never comes back with the browser's back button.
    expect(result).toBe("REDIRECT /app replace");
    // Successes never count against the link limits.
    expect(state.linkFailures).toBe(0);
  });

  it("POST falls back to /start for an invalid next", async () => {
    const result = await outcome(() =>
      confirmEmailLink(
        INITIAL,
        form({ token_hash: TOKEN, type: "invite", next: "https://evil.example/app" }),
      ),
    );
    expect(result).toBe("REDIRECT /start replace");
  });

  it("POST is rate limited per IP and then spends no token", async () => {
    state.limiter.linkVerify = { kind: "blocked", retryAfterSeconds: 600 };
    const result = await outcome(() =>
      confirmEmailLink(INITIAL, form({ token_hash: TOKEN, type: "email" })),
    );
    expect(state.verifyOtp).not.toHaveBeenCalled();
    expect(result).toEqual({ error: expect.stringContaining("10 minuten") });
  });

  it("POST with a refused token records one failure and goes to the login page", async () => {
    state.verifyOtp.mockResolvedValue({ error: { code: "otp_expired" } });
    const result = await outcome(() =>
      confirmEmailLink(INITIAL, form({ token_hash: TOKEN, type: "email" })),
    );
    expect(result).toBe("REDIRECT /login?fout=link replace");
    expect(state.linkFailures).toBe(1);
  });

  it("POST while link sign-in is paused asks for the code and spends no token", async () => {
    state.limiter.linkVerify = { kind: "paused" };
    const result = await outcome(() =>
      confirmEmailLink(INITIAL, form({ token_hash: TOKEN, type: "email" })),
    );
    expect(state.verifyOtp).not.toHaveBeenCalled();
    expect(result).toEqual({
      error: expect.stringContaining("Gebruik de code uit de e-mail"),
    });
  });
});

describe("requestCode", () => {
  it("sends the code after the response and starts a flow", async () => {
    const result = await outcome(() =>
      requestCode(INITIAL, form({ email: " Jan@Example.BE " })),
    );
    expect(result).toBe("REDIRECT /login/code");
    // Nothing is sent before the response is done.
    expect(state.signInWithOtp).not.toHaveBeenCalled();
    await Promise.all(state.afterCallbacks.map((callback) => callback()));
    expect(state.signInWithOtp).toHaveBeenCalledWith({
      email: "jan@example.be",
      options: { shouldCreateUser: false },
    });
    expect(state.cookies.get("cx_flow")?.value).toBeTruthy();
  });

  it("answers a rate-limited request exactly like an allowed one, without a flow or email", async () => {
    const allowed = await outcome(() =>
      requestCode(INITIAL, form({ email: "a@example.be" })),
    );
    state.cookies.clear();
    state.afterCallbacks.length = 0;
    state.limiter.otpRequest = { kind: "blocked", retryAfterSeconds: 900 };

    const blocked = await outcome(() =>
      requestCode(INITIAL, form({ email: "a@example.be" })),
    );

    expect(blocked).toBe(allowed);
    expect(state.afterCallbacks).toHaveLength(0);
    expect(state.cookies.has("cx_flow")).toBe(false);
  });

  it("says it when the network has had enough, and sends nothing", async () => {
    state.limiter.otpRequest = { kind: "network", retryAfterSeconds: 300 };
    const result = await outcome(() =>
      requestCode(INITIAL, form({ email: "a@example.be" })),
    );
    expect(result).toEqual({ error: expect.stringContaining("dit netwerk") });
    expect(result).toEqual({ error: expect.stringContaining("5 minuten") });
    expect(state.afterCallbacks).toHaveLength(0);
    expect(state.cookies.has("cx_flow")).toBe(false);
  });

  it("a code typed without a flow is simply wrong", async () => {
    const result = await outcome(() => verifyCode(INITIAL, form({ code: "123456" })));
    expect(result).toEqual({ error: expect.stringContaining("klopt niet") });
    expect(state.verifyOtp).not.toHaveBeenCalled();
  });

  it("verifies a code within its flow", async () => {
    await outcome(() => requestCode(INITIAL, form({ email: "jan@example.be" })));
    const result = await outcome(() => verifyCode(INITIAL, form({ code: "123 456" })));
    expect(state.verifyOtp).toHaveBeenCalledWith({
      email: "jan@example.be",
      token: "123456",
      type: "email",
    });
    expect(result).toBe("REDIRECT /start replace");
  });
});

describe("a code of eight digits", () => {
  it("reaches Supabase as it is", async () => {
    await outcome(() => requestCode(INITIAL, form({ email: "jan@example.be" })));
    await outcome(() => verifyCode(INITIAL, form({ code: "1234 5678" })));
    expect(state.verifyOtp).toHaveBeenCalledWith(
      expect.objectContaining({ token: "12345678" }),
    );
  });
});

describe("Turnstile (when both keys are set)", () => {
  function enable(answer: unknown, ok = true) {
    state.env.TURNSTILE_ENABLED = true;
    state.env.TURNSTILE_SITE_KEY = "site-key";
    state.env.TURNSTILE_SECRET_KEY = "secret-key";
    const fetchMock = vi.fn(async () =>
      ok ? Response.json(answer) : new Response("down", { status: 503 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("is never asked for on the login request or the email link", async () => {
    const fetchMock = enable({ success: false });
    expect(
      await outcome(() => requestCode(INITIAL, form({ email: "a@example.be" }))),
    ).toBe("REDIRECT /login/code");
    expect(state.otpRequests).toBe(1);
    expect(
      await outcome(() =>
        confirmEmailLink(INITIAL, form({ token_hash: TOKEN, type: "email" })),
      ),
    ).toBe("REDIRECT /start replace");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a pilot form without a token without calling Cloudflare", async () => {
    const fetchMock = enable({ success: true, action: "pilot" });
    expect(await verifyTurnstile(form({}), "pilot")).toBe("failed");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("checks the pilot token server-side", async () => {
    const fetchMock = enable({ success: true, action: "pilot" });
    expect(
      await verifyTurnstile(form({ "cf-turnstile-response": "token-1" }), "pilot"),
    ).toBe("ok");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      expect.objectContaining({ method: "POST" }),
    );
    const body = (
      fetchMock.mock.calls[0] as unknown as [string, { body: URLSearchParams }]
    )[1].body;
    expect(body.get("secret")).toBe("secret-key");
    expect(body.get("response")).toBe("token-1");
    expect(body.get("remoteip")).toBe("203.0.113.7");
  });

  it("rejects a token issued for another form", async () => {
    enable({ success: true, action: "login" });
    expect(
      await verifyTurnstile(form({ "cf-turnstile-response": "token-1" }), "pilot"),
    ).toBe("failed");
    expect(state.opsReports).toEqual([]);
  });

  it("reports an outage to HQ with the status code only", async () => {
    enable(null, false);
    expect(
      await verifyTurnstile(form({ "cf-turnstile-response": "token-1" }), "pilot"),
    ).toBe("unavailable");
    expect(state.opsReports).toEqual([["turnstile", "http_503"]]);
  });
});

describe("Supabase Auth limits", () => {
  it("reports a failed login mail with its code only, and the screen stays the same", async () => {
    state.signInWithOtp.mockResolvedValue({
      error: {
        code: "over_email_send_rate_limit",
        status: 429,
        message: "a@example.be",
      },
    });
    const result = await outcome(() =>
      requestCode(INITIAL, form({ email: "a@example.be" })),
    );
    expect(result).toBe("REDIRECT /login/code");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const callback of state.afterCallbacks) await callback();
    expect(error).toHaveBeenCalledWith(
      "otp_request_failed",
      "over_email_send_rate_limit",
    );
    expect(JSON.stringify(error.mock.calls)).not.toContain("example.be");
    error.mockRestore();
    expect(state.opsReports).toEqual([["otp_request", "over_email_send_rate_limit"]]);
  });

  it("does not report an unknown address", async () => {
    state.signInWithOtp.mockResolvedValue({
      error: { code: "otp_disabled", status: 422 },
    });
    await outcome(() => requestCode(INITIAL, form({ email: "nobody@example.be" })));
    for (const callback of state.afterCallbacks) await callback();
    expect(state.opsReports).toEqual([]);
  });

  it("says 'try later' instead of 'wrong code' when Supabase rate limits a code check", async () => {
    await outcome(() => requestCode(INITIAL, form({ email: "jan@example.be" })));
    state.verifyOtp.mockResolvedValue({
      error: { code: "over_request_rate_limit", status: 429 },
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await outcome(() => verifyCode(INITIAL, form({ code: "123456" })));
    error.mockRestore();
    expect(result).toEqual({ error: expect.stringContaining("lukt nu even niet") });
  });

  it("says 'try later' when Supabase does not answer at all", async () => {
    await outcome(() => requestCode(INITIAL, form({ email: "jan@example.be" })));
    state.verifyOtp.mockResolvedValue({
      error: { name: "AuthRetryableFetchError", status: 0 },
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const code = await outcome(() => verifyCode(INITIAL, form({ code: "123456" })));
    const link = await outcome(() =>
      confirmEmailLink(INITIAL, form({ token_hash: TOKEN, type: "email" })),
    );
    error.mockRestore();
    expect(code).toEqual({ error: expect.stringContaining("lukt nu even niet") });
    expect(link).toEqual({ error: expect.stringContaining("lukt nu even niet") });
    expect(state.linkFailures).toBe(0);
  });

  it("does not count a rate-limited link press as a failed link", async () => {
    state.verifyOtp.mockResolvedValue({ error: { status: 429 } });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await outcome(() =>
      confirmEmailLink(INITIAL, form({ token_hash: TOKEN, type: "email" })),
    );
    error.mockRestore();
    expect(result).toEqual({ error: expect.stringContaining("lukt nu even niet") });
    expect(state.linkFailures).toBe(0);
  });
});

describe("cookie flags", () => {
  it("are Secure, httpOnly and SameSite=Lax in production", async () => {
    state.production = true;
    await setCloxaCookie("cx_test", "value", 60);
    expect(state.cookies.get("cx_test")?.options).toEqual({
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/",
      maxAge: 60,
    });
  });
});
