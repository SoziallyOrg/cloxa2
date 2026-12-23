/**
 * "Nieuw antwoord" without a database column: this device remembers the
 * newest decision the employee has looked at (`decided_at` of a request that
 * is no longer pending, manager-made changes included). A decision newer than
 * that is unseen. Device-local on purpose for the pilot.
 *
 * A manager's change of the employee's hours is also kept one by one: it only
 * counts as seen once it was really on screen (its card on Klok, closed with
 * "Ik heb het gezien", or its item on Vragen). A date would also cover changes
 * that never were.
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

export function seenChangesKey(employeeId: string): string {
  return `cloxa.managerChangesSeen.${employeeId}`;
}

/** Far more than Klok announces at once (two weeks of changes). */
const SEEN_CHANGES_KEPT = 100;

/** The ids of the manager changes seen here, from their stored form. */
export function parseSeenIds(stored: string | null): readonly string[] {
  return stored === null ? [] : stored.split(",").filter(Boolean);
}

/** The new stored form with `ids` added, oldest dropped; null when nothing is new. */
export function addSeenIds(
  stored: string | null,
  ids: readonly string[],
): string | null {
  const known = parseSeenIds(stored);
  const added = ids.filter((id) => !known.includes(id));
  if (added.length === 0) return null;
  return [...known, ...added].slice(-SEEN_CHANGES_KEPT).join(",");
}

/**
 * Which of the items inside the window count as seen: none while the page
 * itself is hidden (a background tab refreshes too).
 */
export function seenOnScreen(
  onScreen: Iterable<string>,
  visibility: DocumentVisibilityState,
): string[] {
  return visibility === "visible" ? [...onScreen] : [];
}

/** Storage can be missing or blocked (private mode): then nothing is remembered. */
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

/** Moves the marker forward only: an older card must not bring the dot back. */
export function markDecisionSeen(employeeId: string, decidedAt: string): void {
  if (hasUnseenAnswer(decidedAt, readSeen(employeeId))) {
    writeSeen(employeeId, decidedAt);
  }
}

export function readSeenChanges(employeeId: string): string | null {
  try {
    return window.localStorage.getItem(seenChangesKey(employeeId));
  } catch {
    return null;
  }
}

/** Remember these manager changes as seen and tell this tab's listeners. */
export function markChangesSeen(employeeId: string, ids: readonly string[]): void {
  const next = addSeenIds(readSeenChanges(employeeId), ids);
  if (next === null) return;
  try {
    window.localStorage.setItem(seenChangesKey(employeeId), next);
    window.dispatchEvent(new Event(SEEN_EVENT));
  } catch {
    // No storage: the card simply stays.
  }
}
