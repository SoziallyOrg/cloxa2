import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createHoldUp,
  startVisibleRefresh,
  type VisibilitySource,
} from "./visible-refresh";

function fakeDocument(initial: DocumentVisibilityState) {
  const listeners = new Set<() => void>();
  const source = {
    visibilityState: initial,
    addEventListener: (_type: "visibilitychange", listener: () => void) => {
      listeners.add(listener);
    },
    removeEventListener: (_type: "visibilitychange", listener: () => void) => {
      listeners.delete(listener);
    },
  };
  return {
    source: source as VisibilitySource,
    listeners,
    set(state: DocumentVisibilityState) {
      source.visibilityState = state;
      for (const listener of listeners) listener();
    },
  };
}

describe("startVisibleRefresh", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("refreshes on the interval while visible", () => {
    const doc = fakeDocument("visible");
    const refresh = vi.fn();
    startVisibleRefresh(doc.source, refresh, 60_000);
    vi.advanceTimersByTime(180_000);
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it("does nothing while hidden and refreshes once on coming back", () => {
    const doc = fakeDocument("visible");
    const refresh = vi.fn();
    startVisibleRefresh(doc.source, refresh, 60_000);
    doc.set("hidden");
    vi.advanceTimersByTime(10 * 60_000);
    expect(refresh).not.toHaveBeenCalled();

    doc.set("visible");
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("starts hidden without refreshing until shown", () => {
    const doc = fakeDocument("hidden");
    const refresh = vi.fn();
    startVisibleRefresh(doc.source, refresh, 60_000);
    vi.advanceTimersByTime(5 * 60_000);
    expect(refresh).not.toHaveBeenCalled();
    doc.set("visible");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("does not double up on a repeated 'visible' event", () => {
    const doc = fakeDocument("visible");
    const refresh = vi.fn();
    startVisibleRefresh(doc.source, refresh, 60_000);
    doc.set("visible");
    vi.advanceTimersByTime(60_000);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("stops and unsubscribes on cleanup", () => {
    const doc = fakeDocument("visible");
    const refresh = vi.fn();
    const stop = startVisibleRefresh(doc.source, refresh, 60_000);
    stop();
    vi.advanceTimersByTime(5 * 60_000);
    expect(refresh).not.toHaveBeenCalled();
    expect(doc.listeners.size).toBe(0);
  });
});

describe("createHoldUp", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("holds the refresh up while busy, but never past the limit", () => {
    let busy = false;
    const heldUp = createHoldUp(() => busy, 30 * 60_000);
    expect(heldUp()).toBe(false);

    busy = true;
    vi.advanceTimersByTime(29 * 60_000);
    expect(heldUp()).toBe(true);
    vi.advanceTimersByTime(60_000);
    expect(heldUp()).toBe(false);
    // And it stays that way: a panel left open never stops it again.
    vi.advanceTimersByTime(60_000);
    expect(heldUp()).toBe(false);

    busy = false;
    expect(heldUp()).toBe(false);
    busy = true;
    expect(heldUp()).toBe(true);
  });

  it("lets a device that slept all night refresh at once", () => {
    const heldUp = createHoldUp(() => true, 30 * 60_000);
    expect(heldUp()).toBe(true);
    vi.setSystemTime(Date.now() + 9 * 3600_000);
    expect(heldUp()).toBe(false);
  });
});
