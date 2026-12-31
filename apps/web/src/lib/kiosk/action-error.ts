/**
 * What the tablet does when a kiosk Server Action call throws instead of
 * answering. Pure apart from the injected storage, so it runs in tests and
 * stays out of the server code.
 *
 * - `reload`: the tablet runs an older build than the server (after a deploy
 *   the action ids change). Only a full page load fixes that.
 * - `network`: no answer (offline, fetch failed, or our own timeout).
 * - `unknown`: anything else; the screen shows the generic error.
 */

export type KioskActionFailure = "reload" | "network" | "unknown";

/** Longest wait for a kiosk answer before the screen says there is no connection. */
export const ACTION_TIMEOUT_MS = 15_000;

/** At most one automatic reload per minute, so a broken deploy cannot loop the tablet. */
export const RELOAD_MIN_INTERVAL_MS = 60_000;
export const RELOAD_STORAGE_KEY = "cloxa.kiosk.reloadedAt";

type ReloadStore = Pick<Storage, "getItem" | "setItem">;

export interface ActionFailureContext {
  /** `Date.now()` */
  readonly now: number;
  /** `navigator.onLine`: `false` is reliable, `true` proves nothing. */
  readonly online: boolean;
  /** `sessionStorage`, or null when the browser refuses it. */
  readonly storage: ReloadStore | null;
}

/** Thrown by {@link withActionTimeout}; counts as a network failure. */
export class KioskActionTimeoutError extends Error {
  constructor() {
    super("kiosk action timed out");
    this.name = "KioskActionTimeoutError";
  }
}

/**
 * Next's `unstable_isUnrecognizedActionError` is an `instanceof` check on a
 * class whose `name` is `UnrecognizedActionError`. Matching the name keeps
 * this module free of Next imports and also catches a copy of the class from
 * another chunk.
 */
function isUnrecognizedAction(error: unknown): boolean {
  return error instanceof Error && error.name === "UnrecognizedActionError";
}

/** Records the reload and says yes, unless one happened less than a minute ago. */
function claimReload(context: ActionFailureContext): boolean {
  const { storage, now } = context;
  if (storage === null) return false;
  try {
    const last = Number(storage.getItem(RELOAD_STORAGE_KEY));
    const since = now - last;
    if (last > 0 && since >= 0 && since < RELOAD_MIN_INTERVAL_MS) return false;
    storage.setItem(RELOAD_STORAGE_KEY, String(now));
    return true;
  } catch {
    // Without a record we cannot rule out a reload loop.
    return false;
  }
}

export function classifyActionError(
  error: unknown,
  context: ActionFailureContext,
): KioskActionFailure {
  if (isUnrecognizedAction(error)) return claimReload(context) ? "reload" : "unknown";
  if (error instanceof KioskActionTimeoutError) return "network";
  // `fetch` rejects with a TypeError when the request never got an answer.
  if (error instanceof TypeError) return "network";
  if (!context.online) return "network";
  return "unknown";
}

/**
 * Rejects with {@link KioskActionTimeoutError} when `promise` takes longer
 * than `ms`. The call itself cannot be cancelled: a late answer is dropped
 * here and never reaches the screen. The caller keeps the idempotency key,
 * so a retry returns the event the late call may have recorded instead of
 * recording a second one.
 */
export function withActionTimeout<T>(
  promise: Promise<T>,
  ms: number = ACTION_TIMEOUT_MS,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new KioskActionTimeoutError()), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
