import { closedGraceEndsAt } from "@cloxa/db";
import { formatBrusselsDate } from "@cloxa/i18n";

/** What `/manage` tells an owner or admin of a closed organization (ADR 018). */
export interface ClosedOrganizationNotice {
  /** Brussels calendar date the organization was closed. */
  readonly closed: string;
  /** Last day on which the data can still be downloaded. */
  readonly until: string;
  /** True once the 30 days are over (the data is not anonymised yet). */
  readonly expired: boolean;
}

/** Null while the organization is open (or when the date is unusable). */
export function closedOrganizationNotice(
  closedAt: string | null,
  now: Date = new Date(),
): ClosedOrganizationNotice | null {
  if (closedAt === null) return null;
  const closed = new Date(closedAt);
  if (Number.isNaN(closed.getTime())) return null;
  const until = closedGraceEndsAt(closedAt);
  return {
    closed: formatBrusselsDate(closed),
    until: formatBrusselsDate(until),
    expired: until.getTime() <= now.getTime(),
  };
}
