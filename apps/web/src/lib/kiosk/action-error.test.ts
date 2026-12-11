import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ACTION_TIMEOUT_MS,
  classifyActionError,
  KioskActionTimeoutError,
  RELOAD_MIN_INTERVAL_MS,
  RELOAD_STORAGE_KEY,
  withActionTimeout,
} from "./action-error";

/** Same shape as Next's UnrecognizedActionError (an Error with that name). */
class UnrecognizedActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnrecognizedActionError";
  }
}

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    items,
  };
}

const NOW = 1_800_000_000_000;

describe("classifyActionError", () => {
  it("reloads once for an action from an older build and records when", () => {
    const storage = memoryStorage();
    const error = new UnrecognizedActionError("Server Action not found");
    expect(classifyActionError(error, { now: NOW, online: true, storage })).toBe(
      "reload",
    );
    expect(storage.items.get(RELOAD_STORAGE_KEY)).toBe(String(NOW));
  });

  it("does not reload again within a minute", () => {
    const storage = memoryStorage({ [RELOAD_STORAGE_KEY]: String(NOW) });
    const error = new UnrecognizedActionError("Server Action not found");
    const later = NOW + RELOAD_MIN_INTERVAL_MS - 1;
    expect(classifyActionError(error, { now: later, online: true, storage })).toBe(
      "unknown",
    );
    expect(storage.items.get(RELOAD_STORAGE_KEY)).toBe(String(NOW));

    const minuteLater = NOW + RELOAD_MIN_INTERVAL_MS;
    expect(
      classifyActionError(error, { now: minuteLater, online: true, storage }),
    ).toBe("reload");
  });

  it("never reloads without session storage to guard against a loop", () => {
    const error = new UnrecognizedActionError("Server Action not found");
    expect(classifyActionError(error, { now: NOW, online: true, storage: null })).toBe(
      "unknown",
    );
    const throwing = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => undefined,
    };
    expect(
      classifyActionError(error, { now: NOW, online: true, storage: throwing }),
    ).toBe("unknown");
  });

  it("treats a failed fetch, our timeout and offline as network", () => {
    const storage = memoryStorage();
    const online = { now: NOW, online: true, storage };
    expect(classifyActionError(new TypeError("Failed to fetch"), online)).toBe(
      "network",
    );
    expect(classifyActionError(new KioskActionTimeoutError(), online)).toBe("network");
    expect(
      classifyActionError(new Error("boom"), { now: NOW, online: false, storage }),
    ).toBe("network");
  });

  it("maps anything else to unknown", () => {
    const context = { now: NOW, online: true, storage: memoryStorage() };
    expect(classifyActionError(new Error("server error"), context)).toBe("unknown");
    expect(classifyActionError("weird", context)).toBe("unknown");
    expect(classifyActionError(null, context)).toBe("unknown");
  });
});

describe("withActionTimeout", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("passes the answer through when it comes in time", async () => {
    vi.useFakeTimers();
    const answer = withActionTimeout(Promise.resolve("ok"));
    await expect(answer).resolves.toBe("ok");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects with a timeout after 15 seconds and drops the late answer", async () => {
    vi.useFakeTimers();
    let resolveLate: (value: string) => void = () => undefined;
    const slow = new Promise<string>((resolve) => {
      resolveLate = resolve;
    });
    let finished = false;
    const outcome = withActionTimeout(slow).then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
    void outcome.then(() => {
      finished = true;
    });

    await vi.advanceTimersByTimeAsync(ACTION_TIMEOUT_MS - 1);
    expect(finished).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    resolveLate("late");

    const settled = await outcome;
    expect(settled).toEqual({ error: expect.any(KioskActionTimeoutError) });
  });
});
