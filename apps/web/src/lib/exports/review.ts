import { isLongShift } from "@/lib/manage/attention";

import type { ExportContent } from "./content";

/**
 * How many shifts of an export deserve a look before it goes anywhere: without a stop,
 * or longer than 12 hours and never corrected (usually a stop given days later). Their
 * hours stay as registered; the maker only gets a warning (ADR 020).
 */
export function shiftsToReview(content: Pick<ExportContent, "rows">): number {
  return content.rows
    .flatMap((row) => row.shifts)
    .filter(
      (shift) =>
        shift.open ||
        (!shift.edited && shift.net_ms !== null && isLongShift(shift.net_ms, 0, null)),
    ).length;
}
