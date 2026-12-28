import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fetchWithTimeout } from "./fetch";

/** A server that takes the call and never answers. */
const hanging = vi.fn(
  (_url: string, init?: RequestInit) =>
    new Promise<Response>((_, reject) => {
      const signal = init?.signal;
      if (signal?.aborted) reject(signal.reason);
      signal?.addEventListener("abort", () => reject(signal.reason));
    }),
);

beforeEach(() => {
  hanging.mockClear();
  vi.stubGlobal("fetch", hanging);
});
afterEach(() => vi.unstubAllGlobals());

describe("fetchWithTimeout", () => {
  it("gives a hanging call up", async () => {
    await expect(
      fetchWithTimeout(20)("https://x.test/rest/v1/a"),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("still ends with the caller's own signal", async () => {
    const own = new AbortController();
    const call = fetchWithTimeout(60_000)("https://x.test", { signal: own.signal });
    own.abort(new Error("mine"));
    await expect(call).rejects.toThrow("mine");
  });

  it("is not multiplied by the library's retries of a read", async () => {
    const client = createClient("https://x.test", "sb_publishable_test", {
      global: { fetch: fetchWithTimeout(20) },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await client.from("sites").select("id");
    expect(data).toBeNull();
    // No database code: `mapClockError` reads that as "unavailable", so a press is kept.
    expect(error?.code).toBe("");
    expect(hanging).toHaveBeenCalledTimes(1);
  });

  it("gives Supabase the time to send a mail", async () => {
    const spy = vi.spyOn(AbortSignal, "timeout");
    const send = fetchWithTimeout(8_000);
    const own = AbortSignal.abort();
    await send("https://x.test/auth/v1/otp", { signal: own }).catch(() => undefined);
    await send("https://x.test/auth/v1/user", { signal: own }).catch(() => undefined);
    expect(spy.mock.calls.map(([ms]) => ms)).toEqual([15_000, 8_000]);
    spy.mockRestore();
  });
});
