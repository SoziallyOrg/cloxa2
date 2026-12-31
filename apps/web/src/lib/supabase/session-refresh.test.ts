import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";

import { NextRequest } from "next/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { mintActivity } from "../auth/session-cookies";
import { MAX_DOUBTFUL } from "./refresh-budget";

/**
 * The whole way of an expired login cookie: our proxy, the real @supabase/ssr and
 * auth-js, and only the network replaced. What matters is what the browser is told to
 * do with its cookie, and how many calls Supabase gets.
 */

const URL_ = "https://project.supabase.example";
const COOKIE_NAME = "sb-project-auth-token";
const USER = "00000000-0000-4000-8000-000000000001";

const jar = vi.hoisted(() => ({
  cookies: [] as { name: string; value: string }[],
  written: [] as { name: string; value: string }[],
}));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    getAll: () => jar.cookies,
    get: (name: string) => jar.cookies.find((cookie) => cookie.name === name),
    set: (name: string, value: string) => jar.written.push({ name, value }),
  }),
}));

type Network = (url: string, init?: RequestInit) => Promise<Response> | Response;
let refreshes: string[];
let answerRefresh: Network;

const published = generateKeyPairSync("ec", { namedCurve: "P-256" });
const stranger = generateKeyPairSync("ec", { namedCurve: "P-256" });

function jwt(
  key: KeyObject,
  expiresAt: number,
  kid = "current",
  claims: object = { aal: "aal1" },
): string {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const signed = `${part({ alg: "ES256", kid, typ: "JWT" })}.${part({ sub: USER, exp: expiresAt, ...claims })}`;
  const signature = sign("sha256", Buffer.from(signed), {
    key,
    dsaEncoding: "ieee-p1363",
  });
  return `${signed}.${signature.toString("base64url")}`;
}

const seconds = () => Math.floor(Date.now() / 1000);

function sessionCookie(
  token: string,
  { refreshToken = "refresh-1", expiresAt = seconds() - 60 } = {},
) {
  const session = {
    access_token: token,
    refresh_token: refreshToken,
    expires_at: expiresAt,
    expires_in: 3600,
    token_type: "bearer",
    user: { id: USER },
  };
  const value = `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`;
  return { name: COOKIE_NAME, value };
}

const expired = (refreshToken?: string) =>
  sessionCookie(jwt(published.privateKey, seconds() - 60), {
    ...(refreshToken ? { refreshToken } : {}),
  });

const json = (status: number, body: object) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
const refused = () =>
  json(400, { error_code: "refresh_token_not_found", msg: "Invalid Refresh Token" });

type Modules = {
  proxy: typeof import("../../proxy").proxy;
  createClient: typeof import("./server").createClient;
  getAuthContext: typeof import("../auth/context").getAuthContext;
};
let modules: Modules;

beforeAll(async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", URL_);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_test");
  vi.stubEnv("CLOXA_SITE_URL", "https://cloxa.example");
  vi.stubEnv("AUTH_HASH_PEPPER", "p".repeat(32));
  vi.stubEnv("FLOW_COOKIE_SECRET", "f".repeat(32));
  vi.stubEnv("CLOXA_PROXY_MODE", "vercel");
  vi.stubEnv(
    "EXPORT_SIGNING_KEY",
    Buffer.from(
      generateKeyPairSync("ed25519").privateKey.export({
        format: "pem",
        type: "pkcs8",
      }),
    ).toString("base64"),
  );
  vi.stubEnv("EXPORT_SIGNING_KEY_ID", "test");
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    if (input.endsWith("/.well-known/jwks.json")) {
      const key = published.publicKey.export({ format: "jwk" });
      return json(200, { keys: [{ ...key, kid: "current", alg: "ES256" }] });
    }
    if (input.includes("grant_type=refresh_token")) {
      refreshes.push(String(init?.body));
      return answerRefresh(input, init);
    }
    throw new Error(`unexpected call: ${input}`);
  });
  modules = {
    proxy: (await import("../../proxy")).proxy,
    createClient: (await import("./server")).createClient,
    getAuthContext: (await import("../auth/context")).getAuthContext,
  };
});

beforeEach(() => {
  refreshes = [];
  answerRefresh = refused;
  jar.cookies = [];
  jar.written = [];
});

let visitor = 0;
/** A request from an address of its own, unless one is given. */
function visit(cookie: { name: string; value: string }, ip = `203.0.113.${++visitor}`) {
  return modules.proxy(
    new NextRequest("https://cloxa.example/app", {
      headers: { cookie: `${cookie.name}=${cookie.value}`, "x-real-ip": ip },
    }),
  );
}

const cookieAfter = (response: Response) => {
  const line = response.headers
    .getSetCookie()
    .find((value) => value.startsWith(`${COOKIE_NAME}=`));
  if (line === undefined) return "untouched";
  return line.startsWith(`${COOKIE_NAME}=;`) ? "deleted" : "renewed";
};

describe("an expired session in the proxy", () => {
  it.each<[string, Network]>([
    ["429", () => json(429, { code: "over_request_rate_limit", message: "slow down" })],
    ["429 with a page", () => new Response("<h1>Too many</h1>", { status: 429 })],
    ["503", () => json(503, { message: "unavailable" })],
    ["500 from Auth", () => json(500, { code: "unexpected_failure", message: "x" })],
    ["wrong API key", () => json(401, { message: "Invalid API key" })],
    ["403 of a gateway", () => json(403, { message: "forbidden" })],
    ["a success without a session", () => new Response("ok", { status: 200 })],
    ["no connection", () => Promise.reject(new TypeError("fetch failed"))],
    ["a timeout", () => Promise.reject(new DOMException("late", "AbortError"))],
  ])("keeps the cookie, and asks once: %s", async (_name, answer) => {
    answerRefresh = answer;
    const response = await visit(expired());
    expect(cookieAfter(response)).toBe("untouched");
    expect(refreshes).toHaveLength(1);
    // The page still gets the cookie, so it knows that somebody was signed in.
    expect(response.headers.get("location")).toBeNull();
  });

  it("drops the cookie when Supabase says that the session is over", async () => {
    expect(cookieAfter(await visit(expired()))).toBe("deleted");
    answerRefresh = () => json(403, { code: "user_banned", message: "banned" });
    expect(cookieAfter(await visit(expired()))).toBe("deleted");
  });

  it("renews the cookie", async () => {
    answerRefresh = () =>
      json(200, {
        access_token: jwt(published.privateKey, seconds() + 3600),
        refresh_token: "refresh-2",
        expires_in: 3600,
        token_type: "bearer",
        user: { id: USER },
      });
    expect(cookieAfter(await visit(expired()))).toBe("renewed");
  });

  it("spends one refresh when a page asks for several things at once", async () => {
    answerRefresh = () => json(503, {});
    await Promise.all([visit(expired()), visit(expired()), visit(expired())]);
    expect(refreshes).toHaveLength(1);
  });

  it("never asks Supabase about a token somebody else signed", async () => {
    const forged = sessionCookie(jwt(stranger.privateKey, seconds() - 60));
    expect(cookieAfter(await visit(forged))).toBe("deleted");
    expect(refreshes).toHaveLength(0);
  });

  it("limits made-up cookies per address, and keeps the ones it did not ask about", async () => {
    const ip = "198.51.100.1";
    const madeUp = (n: number) =>
      sessionCookie(jwt(stranger.privateKey, seconds() - 60, `kid-${n}`), {
        refreshToken: `made-up-${n}`,
      });
    for (let n = 0; n < MAX_DOUBTFUL + 5; n += 1) await visit(madeUp(n), ip);
    expect(refreshes).toHaveLength(MAX_DOUBTFUL);
    expect(cookieAfter(await visit(madeUp(99), ip))).toBe("untouched");

    // A colleague on the same network has a real login: that one still goes through.
    answerRefresh = () => json(429, {});
    await visit(expired("colleague"), ip);
    expect(refreshes).toHaveLength(MAX_DOUBTFUL + 1);
  });
});

describe("a page after the proxy got no answer", () => {
  it("does not ask again, keeps the cookie and shows an error, not the login", async () => {
    jar.cookies = [expired()];
    await expect(modules.getAuthContext()).rejects.toThrow("session_unavailable");
    expect(refreshes).toHaveLength(0);
    expect(jar.written).toEqual([]);
  });

  it("is signed out without a cookie", async () => {
    expect(await modules.getAuthContext()).toEqual({ kind: "anonymous" });
  });

  it("uses a session that is about to end but still valid", async () => {
    const expiresAt = seconds() + 30;
    jar.cookies = [sessionCookie(jwt(published.privateKey, expiresAt), { expiresAt })];
    const supabase = await modules.createClient();
    const { data } = await supabase.auth.getClaims();
    expect(data?.claims.sub).toBe(USER);
    expect(refreshes).toHaveLength(0);
    expect(jar.written).toEqual([]);
  });
});

describe("the idle clock of an open /manage page", () => {
  /** A manager with a fresh second factor, last active `minutesAgo`. */
  async function idleClock(minutesAgo: number, method: string, headers: object) {
    const expiresAt = seconds() + 3600;
    const token = jwt(published.privateKey, expiresAt, "current", {
      aal: "aal2",
      amr: [{ method: "totp", timestamp: seconds() - 3600 }],
    });
    const session = sessionCookie(token, { expiresAt });
    const active = mintActivity(USER, "f".repeat(32), Date.now() - minutesAgo * 60_000);
    const response = await modules.proxy(
      new NextRequest("https://cloxa.example/manage/actief", {
        method,
        headers: {
          cookie: `${session.name}=${session.value}; cx_act=${active}`,
          ...headers,
        },
      }),
    );
    return {
      renewed: response.headers.getSetCookie().some((c) => c.startsWith("cx_act=")),
      location: response.headers.get("location"),
    };
  }
  const report = { "x-cloxa-activity": "1" };

  it("is renewed by a reported click, not by a refresh of the page", async () => {
    expect((await idleClock(20, "POST", report)).renewed).toBe(true);
    expect((await idleClock(20, "GET", { rsc: "1" })).renewed).toBe(false);
  });

  it("cannot be started again by a report once it has run out", async () => {
    const late = await idleClock(31, "POST", report);
    expect(late.renewed).toBe(false);
    expect(late.location).toContain("/manage/beveiliging/controle");
  });
});
