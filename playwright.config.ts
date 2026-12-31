import { execSync } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";

import { defineConfig, devices } from "@playwright/test";

/**
 * E2E against the local Supabase stack. Needs `pnpm db:start` and
 * `pnpm --filter @cloxa/web dev:seed`; see apps/web/e2e. In CI only by hand and on a
 * release tag (.github/workflows/e2e.yml).
 */
const PORT = 3100;
// localhost, not 127.0.0.1: browsers accept `Secure` cookies over http only there.
// Safari's engine does not even there: E2E_CERTS names a folder with a certificate and
// the tests then go through apps/web/e2e/https-proxy.mjs.
const CERTS = process.env["E2E_CERTS"];
const HTTPS_PORT = 3143;
const BASE_URL = CERTS ? `https://localhost:${HTTPS_PORT}` : `http://localhost:${PORT}`;

/** What every visitor and employee does; the rest is tested in Chromium. */
const EVERY_BROWSER = /(auth|csp|employee|public)\.spec\.ts$/;

function localSupabase(): Record<string, string> {
  const status = JSON.parse(
    execSync("supabase status -o json", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }),
  ) as Record<string, string>;
  return {
    NEXT_PUBLIC_SUPABASE_URL: status["API_URL"] ?? "",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: status["PUBLISHABLE_KEY"] ?? "",
    SUPABASE_SECRET_KEY: status["SECRET_KEY"] ?? "",
  };
}

// Fresh per run: nothing here outlives the test server.
const secret = () => randomBytes(32).toString("base64url");
const exportSigningKey = () =>
  Buffer.from(
    generateKeyPairSync("ed25519").privateKey.export({ format: "pem", type: "pkcs8" }),
  ).toString("base64");

// The app trusts `x-real-ip` (CLOXA_PROXY_MODE=vercel), as behind the real
// platform. One random address per run (198.18.0.0/15, reserved for testing)
// keeps repeated runs out of each other's per-IP limiter buckets.
const [a = 0, b = 0] = randomBytes(2);
const clientIp = `198.${18 + (a & 1)}.${b}.${(a >> 1) + 1}`;

export default defineConfig({
  testDir: "apps/web/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: BASE_URL,
    ignoreHTTPSErrors: CERTS !== undefined,
    trace: "retain-on-failure",
    extraHTTPHeaders: { "x-real-ip": clientIp },
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    // `playwright test --project=iphone --project=firefox`, with E2E_CERTS.
    { name: "iphone", testMatch: EVERY_BROWSER, use: { ...devices["iPhone 15"] } },
    {
      name: "firefox",
      testMatch: EVERY_BROWSER,
      use: { ...devices["Desktop Firefox"] },
    },
    // Design-review screenshots (`pnpm screens`), never part of `pnpm e2e`.
    {
      name: "screens",
      testMatch: /\.screens\.ts$/,
      use: {
        ...devices["Desktop Chrome"],
        locale: "nl-BE",
        timezoneId: "Europe/Brussels",
        // Native date/time pickers follow the browser language, not `locale`.
        launchOptions: { args: ["--lang=nl-BE"] },
      },
    },
  ],
  webServer: [
    {
      // A production build (`next build && next start`): exercises the real CSP
      // and Secure cookies, and does not clash with a `next dev` that may already
      // run for this app. Docker builds the standalone server instead (see
      // next.config.ts), which pnpm symlinks make unusable on Windows.
      command: `pnpm --filter @cloxa/web build && pnpm --filter @cloxa/web exec next start --port ${PORT}`,
      url: `http://localhost:${PORT}/login`,
      reuseExistingServer: false,
      timeout: 300_000,
      env: {
        ...localSupabase(),
        CLOXA_SITE_URL: BASE_URL,
        CLOXA_PROXY_MODE: "vercel",
        AUTH_HASH_PEPPER: secret(),
        FLOW_COOKIE_SECRET: secret(),
        EXPORT_SIGNING_KEY: exportSigningKey(),
        EXPORT_SIGNING_KEY_ID: "e2e",
        // The dev-only /preview route, for `pnpm screens` (404 in real production).
        CLOXA_PREVIEW: "1",
        PORT: String(PORT),
        HOSTNAME: "127.0.0.1",
      },
    },
    ...(CERTS
      ? [
          {
            command: `node apps/web/e2e/https-proxy.mjs ${HTTPS_PORT} ${PORT} "${CERTS}"`,
            port: HTTPS_PORT,
            reuseExistingServer: false,
          },
        ]
      : []),
  ],
});
