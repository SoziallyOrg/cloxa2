import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  TURNSTILE_PAGE,
  turnstileAllowedOn,
  turnstileEnabled,
} from "./turnstile-config";

// apps/web/src/lib/auth -> apps/web/src.
const SRC_DIR = path.join(__dirname, "..", "..");

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return tsxFiles(full);
    return entry.name.endsWith(".tsx") ? [full] : [];
  });
}

/**
 * A next/link to the form is a client-side navigation: the browser keeps the CSP
 * of the page it came from, which blocks the Turnstile iframe.
 */
const CLIENT_LINK_TO_FORM =
  /<Link\b[^>]*?href=(?:\{TURNSTILE_PAGE\}|\{?["'`]\/aanvragen(?=["'`?#]))/;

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

  it("points at a real page", () => {
    const page = path.join(SRC_DIR, "app", ...TURNSTILE_PAGE.split("/"), "page.tsx");
    expect(readFileSync(page, "utf8")).toContain("export default");
  });

  it("is reached only by a full page load, never by a next/link", () => {
    expect(CLIENT_LINK_TO_FORM.test('<Link href="/aanvragen" className="x">')).toBe(
      true,
    );
    expect(CLIENT_LINK_TO_FORM.test("<Link\n  href={TURNSTILE_PAGE}>")).toBe(true);
    expect(CLIENT_LINK_TO_FORM.test('<Link href="/aanvragen/verstuurd">')).toBe(false);
    expect(CLIENT_LINK_TO_FORM.test('<a href="/aanvragen">')).toBe(false);

    const offenders = tsxFiles(SRC_DIR).filter((file) =>
      CLIENT_LINK_TO_FORM.test(readFileSync(file, "utf8")),
    );
    expect(offenders.map((file) => path.relative(SRC_DIR, file))).toEqual([]);
  });
});
