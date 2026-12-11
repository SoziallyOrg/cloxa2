/**
 * Transport helpers for calls that must survive a flaky network or a deploy:
 * a timeout that never rejects, and a reload that can't loop. Pure apart from
 * the injected browser pieces, so they are unit-testable without a DOM.
 */

export const TIMED_OUT = Symbol("timed-out");

/**
 * Resolves with the promise's value, or `TIMED_OUT` once `ms` have passed.
 * The late answer (if it ever comes) is ignored; a rejection after the
 * timeout is swallowed so it can't surface as an unhandled rejection.
 */
export async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
    promise.catch(() => {});
  }
}

const RELOAD_KEY = "cloxa:stale-reload-at";
const RELOAD_MIN_GAP_MS = 60_000;

interface ReloadDeps {
  now?: number;
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
  reload?: () => void;
}

/**
 * Reloads the page, but at most once a minute (the timestamp lives in
 * sessionStorage), so a build that stays out of sync can never loop.
 * Returns whether it reloaded.
 */
export function reloadOncePerMinute(deps: ReloadDeps = {}): boolean {
  const now = deps.now ?? Date.now();
  let storage: ReloadDeps["storage"];
  try {
    storage = deps.storage === undefined ? window.sessionStorage : deps.storage;
  } catch {
    storage = null;
  }
  // No storage means no way to guard against a loop: don't reload.
  if (!storage) return false;
  try {
    const last = Number(storage.getItem(RELOAD_KEY));
    if (Number.isFinite(last) && last > 0 && now - last < RELOAD_MIN_GAP_MS)
      return false;
    storage.setItem(RELOAD_KEY, String(now));
  } catch {
    return false;
  }
  (deps.reload ?? (() => window.location.reload()))();
  return true;
}

/** How long a live clock press may take before it is kept on the device. */
export const CLOCK_TIMEOUT_MS = 12_000;
/** How long one queued entry may take to sync before the run stops. */
export const SYNC_SEND_TIMEOUT_MS = 15_000;
/** Lets the "saved on your device" confirmation show before a stale page reloads. */
export const STALE_RELOAD_DELAY_MS = 2_500;

let pressesInFlight = 0;

/** A live press is on the wire: the page must not refresh underneath it. */
export function trackPress<T>(run: () => Promise<T>): Promise<T> {
  pressesInFlight += 1;
  return run().finally(() => {
    pressesInFlight -= 1;
  });
}

export const isPressInFlight = () => pressesInFlight > 0;
