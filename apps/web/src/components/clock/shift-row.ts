/** Pure formatting for one `ShiftList` row. */
import { formatBrusselsShortDate, formatBrusselsTime, t } from "@cloxa/i18n";
import { brusselsDayKey, isForgottenShift, workedMs, type Shift } from "@cloxa/domain";

import { formatDurationMs } from "./format";

export interface ShiftRow {
  readonly date: string;
  /**
   * "08:00–12:30", or ending in "nog bezig" while the shift is open and in
   * "stop ontbreekt" once it is open for longer than a shift can be.
   * An end on another Brussels day carries its day: "22:00–di 29 sep 06:05".
   */
  readonly range: string;
  readonly pause: string;
  /** Up to now while the shift is open; "—" for a forgotten stop, which counts for nothing. */
  readonly net: string;
  readonly edited: boolean;
  /** Contains an event that was queued offline and synced later. */
  readonly offline: boolean;
  /** "2 u 10 min": how late the offline events reached the server, if known. */
  readonly offlineSkew: string | null;
}

/**
 * "08:00–12:30". When the end falls on another Brussels day the short day
 * goes before it ("08:00–di 29 sep 08:05"), so a 24-hour shift never reads
 * like a five-minute one.
 */
export function formatShiftRange(
  start: number,
  end: number | null,
  stopMissing = false,
): string {
  const from = formatBrusselsTime(new Date(start));
  if (end === null) {
    return `${from}–${t(stopMissing ? "shifts.stopMissing" : "shifts.openEnd")}`;
  }
  const to = formatBrusselsTime(new Date(end));
  return brusselsDayKey(end) === brusselsDayKey(start)
    ? `${from}–${to}`
    : `${from}–${formatBrusselsShortDate(new Date(end))} ${to}`;
}

export function formatShiftRow(shift: Shift, now: number): ShiftRow {
  const stopMissing = isForgottenShift(shift, now);
  return {
    date: formatBrusselsShortDate(new Date(shift.start)),
    range: formatShiftRange(shift.start, shift.end, stopMissing),
    pause: formatDurationMs(shift.breakMs),
    net: stopMissing ? t("common.none") : formatDurationMs(workedMs(shift, now)),
    edited: shift.edited,
    offline: shift.hasOffline,
    offlineSkew:
      shift.hasOffline && shift.offlineSkewMs !== null
        ? formatDurationMs(Math.max(0, shift.offlineSkewMs))
        : null,
  };
}
