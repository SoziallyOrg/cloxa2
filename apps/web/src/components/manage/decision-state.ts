/**
 * What the request cards remember about a decision while the page is open, and
 * the two small rules around it. Pure: nothing is stored on the device.
 */
import type { CatalogKey } from "@cloxa/i18n";

export type Decision = "approved" | "rejected";

export interface DecisionState {
  /** The reject reason as typed; present means the reject form is open. */
  readonly draft?: string | undefined;
  /** Why the last attempt did not go through. */
  readonly errorKey?: CatalogKey | undefined;
  /** Somebody was busy elsewhere when that came in: it takes no focus. */
  readonly quiet?: boolean | undefined;
  /** The decision on its way (it stays on success: the request leaves the list). */
  readonly sending?: Decision | undefined;
}

/** The hours changed in the meantime: refusing then starts with a ready reason. */
export function isOutdatedDecision(errorKey: CatalogKey | undefined): boolean {
  return (
    errorKey === "manageVragen.errorStale" ||
    errorKey === "manageVragen.errorConflict" ||
    errorKey === "manageVragen.errorInvalidSequence"
  );
}

/**
 * The request after `id`, or null when it was the last. `ids` may repeat: the
 * cards and the table are both in the page, in the same order.
 */
export function nextRequestId(ids: readonly string[], id: string): string | null {
  const unique = [...new Set(ids)];
  const index = unique.indexOf(id);
  return index === -1 ? null : (unique[index + 1] ?? null);
}
