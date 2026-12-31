import { describe, expect, it, vi } from "vitest";

import {
  isPressInFlight,
  reloadOncePerMinute,
  TIMED_OUT,
  trackPress,
  withTimeout,
} from "./transport";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  };
}

describe("withTimeout", () => {
  it("returns the value when the call is fast enough", async () => {
    await expect(withTimeout(Promise.resolve(7), 50)).resolves.toBe(7);
  });

  it("gives up on a hung call and ignores its late rejection", async () => {
    vi.useFakeTimers();
    const hung = new Promise<number>((_, reject) =>
      setTimeout(() => reject(new Error("late")), 500),
    );
    const raced = withTimeout(hung, 100);
    await vi.advanceTimersByTimeAsync(100);
    await expect(raced).resolves.toBe(TIMED_OUT);
    await vi.advanceTimersByTimeAsync(500);
    vi.useRealTimers();
  });

  it("passes a fast rejection through", async () => {
    await expect(
      withTimeout(Promise.reject(new TypeError("Load failed")), 50),
    ).rejects.toThrow("Load failed");
  });
});

describe("reloadOncePerMinute", () => {
  it("reloads once and then holds off for a minute", () => {
    const storage = memoryStorage();
    const reload = vi.fn();
    expect(reloadOncePerMinute({ now: 1_000_000, storage, reload })).toBe(true);
    expect(reloadOncePerMinute({ now: 1_030_000, storage, reload })).toBe(false);
    expect(reloadOncePerMinute({ now: 1_061_000, storage, reload })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("does not reload without storage (no way to stop a loop)", () => {
    const reload = vi.fn();
    expect(reloadOncePerMinute({ now: 1, storage: null, reload })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("trackPress", () => {
  it("is in flight only while the call runs", async () => {
    let finish!: () => void;
    const call = trackPress(() => new Promise<void>((resolve) => (finish = resolve)));
    expect(isPressInFlight()).toBe(true);
    finish();
    await call;
    expect(isPressInFlight()).toBe(false);
  });
});
