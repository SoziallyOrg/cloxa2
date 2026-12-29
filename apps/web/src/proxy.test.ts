import { generateKeyPairSync } from "node:crypto";

import { NextRequest, NextResponse } from "next/server";
import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  applyNoStore,
  applySecurityHeaders,
  isNoStorePath,
} from "./lib/security/proxy-headers";

vi.mock("server-only", () => ({}));

type Proxy = typeof import("./proxy").proxy;
let proxy: Proxy;
let matcher: readonly string[];

beforeAll(async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.example");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_test");
  vi.stubEnv("CLOXA_SITE_URL", "https://cloxa.example");
  vi.stubEnv("AUTH_HASH_PEPPER", "p".repeat(32));
  vi.stubEnv("FLOW_COOKIE_SECRET", "f".repeat(32));
  // Required in production.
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
  const loaded = await import("./proxy");
  ({ proxy } = loaded);
  ({ matcher } = loaded.config);
});

function nonceFrom(csp: string): string {
  const match = /'nonce-([^']+)'/.exec(csp);
  if (!match?.[1]) throw new Error("no nonce in CSP");
  return match[1];
}

describe("proxy", () => {
  it("keeps the nonce CSP and forwards the same nonce to the app", async () => {
    const response = await proxy(new NextRequest("https://cloxa.example/login"));
    const csp = response.headers.get("Content-Security-Policy") ?? "";

    expect(csp).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("img-src 'self' data: blob:");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(response.headers.get("Strict-Transport-Security")).toContain("max-age=");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");

    // NextResponse.next({ request }) exposes forwarded request headers like this.
    expect(response.headers.get("x-middleware-request-x-nonce")).toBe(nonceFrom(csp));
    expect(response.headers.get("x-middleware-request-content-security-policy")).toBe(
      csp,
    );
  });

  it("uses a fresh nonce per request", async () => {
    const first = await proxy(new NextRequest("https://cloxa.example/"));
    const second = await proxy(new NextRequest("https://cloxa.example/"));
    expect(nonceFrom(first.headers.get("Content-Security-Policy") ?? "")).not.toBe(
      nonceFrom(second.headers.get("Content-Security-Policy") ?? ""),
    );
  });

  it("keeps shared caches away from authenticated paths", async () => {
    const response = await proxy(new NextRequest("https://cloxa.example/app"));
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    const landing = await proxy(new NextRequest("https://cloxa.example/"));
    expect(landing.headers.get("Cache-Control")).toBeNull();
  });

  it("treats an Auth failure as signed out instead of crashing", async () => {
    const { readClaims } = await import("./lib/supabase/proxy");
    const failing = {
      auth: { getClaims: () => Promise.reject(new TypeError("fetch failed")) },
    };
    await expect(readClaims(failing as never)).resolves.toBeNull();
    const signedIn = {
      auth: { getClaims: () => Promise.resolve({ data: { claims: { sub: "u" } } }) },
    };
    await expect(readClaims(signedIn as never)).resolves.toEqual({ sub: "u" });
  });

  it("leaves signed-out /manage requests to the server layout", async () => {
    const response = await proxy(new NextRequest("https://cloxa.example/manage"));
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("Content-Security-Policy")).toContain("'nonce-");
  });
});

describe("isNoStorePath / applyNoStore", () => {
  it("matches the authenticated areas, not lookalikes", () => {
    for (const path of [
      "/app",
      "/app/uren",
      "/manage",
      "/manage/team",
      "/kiosk/koppelen",
      "/auth/confirm",
      "/login",
      "/mijn-gegevens",
      "/start",
      "/start/aanmelden",
    ]) {
      expect(isNoStorePath(path), path).toBe(true);
    }
    for (const path of ["/", "/apple-icon.png", "/applesauce", "/privacy"]) {
      expect(isNoStorePath(path), path).toBe(false);
    }
  });

  it("only touches responses on those paths", () => {
    const inside = applyNoStore({ headers: new Headers() }, "/app");
    const outside = applyNoStore({ headers: new Headers() }, "/privacy");
    expect(inside.headers.get("Cache-Control")).toBe("private, no-store");
    expect(outside.headers.get("Cache-Control")).toBeNull();
  });
});

describe("matcher", () => {
  it("leaves only the two health probes out, not what looks like them", () => {
    const runs = (path: string) =>
      matcher.some((pattern) => new RegExp(`^${pattern}$`).test(path));
    expect(runs("/healthz")).toBe(false);
    expect(runs("/healthz/diep")).toBe(false);
    for (const path of ["/app", "/healthz/iets", "/healthz/diep/x", "/healthzdiep"]) {
      expect(runs(path), path).toBe(true);
    }
  });
});

describe("applySecurityHeaders", () => {
  it("adds headers to redirects without dropping their cookies", () => {
    const response = NextResponse.redirect("https://cloxa.example/login");
    response.cookies.set("sb-test-auth-token", "value", { httpOnly: true });
    response.headers.set("Content-Security-Policy", "default-src *");

    applySecurityHeaders(response, { "Content-Security-Policy": "default-src 'self'" });

    expect(response.headers.get("Content-Security-Policy")).toBe("default-src 'self'");
    expect(response.headers.get("set-cookie")).toContain("sb-test-auth-token=value");
    expect(response.headers.get("location")).toBe("https://cloxa.example/login");
  });
});
