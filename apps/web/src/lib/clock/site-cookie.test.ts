import { beforeEach, describe, expect, it, vi } from "vitest";

/** The chosen site is a Cloxa cookie: logout's clear-all removes it too. */

const jar = vi.hoisted(
  () => new Map<string, { value: string; options: Record<string, unknown> }>(),
);

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const cookie = jar.get(name);
      return cookie ? { name, value: cookie.value } : undefined;
    },
    getAll: () => [...jar].map(([name, { value }]) => ({ name, value })),
    set: (name: string, value: string, options: Record<string, unknown>) => {
      jar.set(name, { value, options });
    },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({ requestIsSecure: async () => true }));

const { COOKIE } = await import("@/lib/auth/cookies");
const { clearAllCloxaCookies } = await import("@/lib/auth/server-cookies");
const { SITE_COOKIE, readChosenSiteId, setChosenSiteId } =
  await import("./site-cookie");

const SITE = "00000000-0000-4000-8000-00000000000a";

beforeEach(() => jar.clear());

describe("site cookie", () => {
  it("is the registered cx_site cookie", () => {
    expect(SITE_COOKIE).toBe(COOKIE.site);
    expect(SITE_COOKIE).toBe("cx_site");
  });

  it("is set with the standard flags for 30 days", async () => {
    await setChosenSiteId(SITE);
    expect(await readChosenSiteId()).toBe(SITE);
    expect(jar.get("cx_site")?.options).toMatchObject({
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/",
      maxAge: 30 * 24 * 3600,
    });
  });

  it("is cleared on logout", async () => {
    await setChosenSiteId(SITE);
    jar.set("theme", { value: "dark", options: {} });

    await clearAllCloxaCookies();

    expect(jar.get("cx_site")).toMatchObject({
      value: "",
      options: { maxAge: 0, path: "/" },
    });
    expect(jar.get("theme")?.value).toBe("dark");
  });
});
