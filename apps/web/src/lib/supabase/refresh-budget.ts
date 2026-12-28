import type { RefreshVerdict } from "./session-refresh";

/**
 * How many session refreshes one address may cause.
 *
 * Supabase counts all our refreshes together, for the one address of our server.
 * Anybody can send us a made-up, expired login cookie, and every one of those costs a
 * call. Without a limit per visitor a stranger uses up the room of everyone.
 *
 * People who share one address (a company, a building) are not in each other's way:
 * what counts tightly is only a refresh that Supabase refused, and only for a cookie
 * whose signature we could not check ourselves. Kept in memory, per server process.
 */

const WINDOW_MS = 5 * 60_000;
/** Refused by Supabase, or still on its way, for unproven cookies. */
export const MAX_DOUBTFUL = 30;
/** Everything together: far above a large team that starts at the same moment. */
export const MAX_REFRESHES = 600;
/** Bounds the memory; the address seen longest ago makes room. */
const MAX_ADDRESSES = 10_000;

interface Counter {
  endsAt: number;
  doubtful: number;
  all: number;
}

export interface RefreshBudget {
  /** Null when this address has had enough for now; else tell how it ended. */
  take(address: string, proven: boolean): ((verdict: RefreshVerdict) => void) | null;
}

export function createRefreshBudget(
  now: () => number = Date.now,
  maxAddresses: number = MAX_ADDRESSES,
): RefreshBudget {
  const counters = new Map<string, Counter>();

  function counterFor(address: string): Counter {
    const known = counters.get(address);
    if (known && known.endsAt > now()) return known;
    counters.delete(address);
    if (counters.size >= maxAddresses) {
      // Windows all last equally long, so the first one in is the first to end.
      const oldest = counters.keys().next();
      if (!oldest.done) counters.delete(oldest.value);
    }
    const counter = { endsAt: now() + WINDOW_MS, doubtful: 0, all: 0 };
    counters.set(address, counter);
    return counter;
  }

  return {
    take(address, proven) {
      const counter = counterFor(address);
      if (counter.all >= MAX_REFRESHES) return null;
      if (!proven && counter.doubtful >= MAX_DOUBTFUL) return null;
      // Counted before the call, so many at once cannot slip under the limit.
      counter.all += 1;
      if (!proven) counter.doubtful += 1;
      return (verdict) => {
        // No answer took no room at Supabase, and an outage must not last longer here.
        if (verdict === "unanswered") counter.all -= 1;
        if (!proven && verdict !== "over") counter.doubtful -= 1;
      };
    },
  };
}
