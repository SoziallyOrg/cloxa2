/**
 * "Nieuw antwoord" without a database column: this device remembers the
 * newest decision the employee has looked at (`decided_at` of a request that
 * is no longer pending, manager-made changes included). A decision newer than
 * that is unseen. Device-local on purpose for the pilot.
 */

export const SEEN_EVENT = "cloxa:vragenSeen";

export function seenKey(employeeId: string): string {
  return `cloxa.vragenSeen.${employeeId}`;
}

/** True when the newest decision is later than the one last seen here. */
export function hasUnseenAnswer(
  latestDecidedAt: string | null,
  seenAt: string | null,
): boolean {
  if (latestDecidedAt === null) return false;
  const latest = Date.parse(latestDecidedAt);
  if (Number.isNaN(latest)) return false;
  if (seenAt === null) return true;
  const seen = Date.parse(seenAt);
  return Number.isNaN(seen) || latest > seen;
}

/** Storage can be missing or blocked (private mode): then nothing is "new". */
export function readSeen(employeeId: string): string | null {
  try {
    return window.localStorage.getItem(seenKey(employeeId));
  } catch {
    return null;
  }
}

/** Remember `latestDecidedAt` as seen and tell this tab's listeners. */
export function writeSeen(employeeId: string, latestDecidedAt: string): void {
  try {
    window.localStorage.setItem(seenKey(employeeId), latestDecidedAt);
    window.dispatchEvent(new Event(SEEN_EVENT));
  } catch {
    // No storage: the marker simply stays.
  }
}
