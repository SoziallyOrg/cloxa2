import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const PEPPER = "p".repeat(32);

function stubValidEnv(): void {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.example");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_test");
  vi.stubEnv("CLOXA_SITE_URL", "https://cloxa.example");
  vi.stubEnv("AUTH_HASH_PEPPER", PEPPER);
  vi.stubEnv("FLOW_COOKIE_SECRET", "f".repeat(32));
  vi.stubEnv("CLOXA_PROXY_MODE", "vercel");
}

async function getHealth(): Promise<Response> {
  // Fresh module graph so env.server re-validates the stubbed env.
  const { GET } = await import("./route");
  return GET();
}

beforeEach(() => {
  vi.resetModules();
  stubValidEnv();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /healthz", () => {
  it("returns 200 ok when the runtime env is valid", async () => {
    const response = await getHealth();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ status: "ok" });
  });

  it("returns 503 config without details when the env is invalid", async () => {
    vi.stubEnv("AUTH_HASH_PEPPER", "too-short");
    vi.stubEnv("CLOXA_SITE_URL", "not a url");
    const response = await getHealth();
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const body = await response.text();
    expect(JSON.parse(body)).toEqual({ status: "config" });
    expect(body).not.toMatch(/AUTH_HASH_PEPPER|CLOXA_SITE_URL|too-short/);
  });

  it("returns 503 when a required variable is missing", async () => {
    vi.stubEnv("SUPABASE_SECRET_KEY", undefined);
    const response = await getHealth();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: "config" });
  });
});
