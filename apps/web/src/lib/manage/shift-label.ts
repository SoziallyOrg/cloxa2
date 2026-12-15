import { brusselsDayKey, type Shift } from "@cloxa/domain";
import { formatBrusselsShortDate, formatBrusselsTime, t } from "@cloxa/i18n";

/** "08:00–12:30", or with both days when the shift runs past midnight. */
function rangeLabel(shift: Shift): string {
  const start = new Date(shift.start);
  const end = shift.end === null ? null : new Date(shift.end);
  const endLabel = end ? formatBrusselsTime(end) : t("shifts.openEnd");
  if (end && brusselsDayKey(shift.start) !== brusselsDayKey(shift.end!)) {
    return `${formatBrusselsShortDate(start)} ${formatBrusselsTime(start)}–${formatBrusselsShortDate(end)} ${endLabel}`;
  }
  return `${formatBrusselsTime(start)}–${endLabel}`;
}

/** The "Resultaat" line of a correction request; null when there is no reliable range. */
export function resultingShiftLabel(shifts: readonly Shift[]): string | null {
  return shifts.length === 0 ? null : shifts.map(rangeLabel).join(", ");
}
