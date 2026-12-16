/** Wait before the next automatic retry of a failed kiosk load: 5 s, 10 s, 20 s ... at most 60 s. */
export function retryDelayMs(failures: number): number {
  return Math.min(5_000 * 2 ** Math.max(0, failures), 60_000);
}

/** Failures in a row; a failure long after the last one starts over (a new blip). */
export const RETRY_RESET_MS = 10 * 60_000;

export function nextFailureCount(
  previous: { failures: number; at: number },
  now: number,
): number {
  return now - previous.at > RETRY_RESET_MS ? 0 : previous.failures + 1;
}
