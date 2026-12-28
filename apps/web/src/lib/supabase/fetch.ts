/**
 * The one `fetch` every server-side Supabase client uses: a call that hangs is
 * given up, so it never keeps a page, a clock press or the kiosk waiting.
 *
 * Giving up does not undo the call: Supabase may still finish it. Whatever must
 * not happen twice carries its own idempotency key (`rpc_clock`,
 * `rpc_clock_offline`, `rpc_kiosk_clock`), never a second try without one.
 */

/** Below the 12 s after which the phone keeps a press itself (`CLOCK_TIMEOUT_MS`). */
export const SUPABASE_TIMEOUT_MS = 8_000;
/**
 * Exports, downloads and the chain check: the database stops a long statement
 * itself, but megabytes still have to travel after (or before) it.
 */
export const LONG_CALL_TIMEOUT_MS = 60_000;
/** Supabase Auth sends the e-mail before it answers, and gives up itself after 10 s. */
const MAIL_TIMEOUT_MS = 15_000;
const SENDS_MAIL = /\/auth\/v1\/(otp|invite)(\?|$)/;

type Fetch = typeof fetch;

function urlOf(input: Parameters<Fetch>[0]): string {
  return typeof input === "string"
    ? input
    : input instanceof URL
      ? input.href
      : input.url;
}

/** Ends at the timeout or with the caller's own signal, whichever comes first. */
export function fetchWithTimeout(timeoutMs: number = SUPABASE_TIMEOUT_MS): Fetch {
  return async (input, init) => {
    const limit = SENDS_MAIL.test(urlOf(input))
      ? Math.max(timeoutMs, MAIL_TIMEOUT_MS)
      : timeoutMs;
    const timeout = AbortSignal.timeout(limit);
    const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    try {
      return await fetch(input, { ...init, signal });
    } catch (error) {
      // As an AbortError: postgrest-js tries a read again after any other failure,
      // and three more timeouts are what this is here to prevent.
      if (timeout.aborted) throw new DOMException("supabase_timeout", "AbortError");
      throw error;
    }
  };
}
