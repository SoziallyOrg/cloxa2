/**
 * The schedule on paper: every day of the coming weeks, and every saved version with
 * its planned hours. Pure, so it is testable without a database.
 */
import type { SchedulePattern } from "@cloxa/db";
import { formatBrusselsTime, t } from "@cloxa/i18n";

import { addDays } from "@/lib/corrections/days";

import type { PlannedRow } from "./batch";
import { SCHEDULE_DAY_KEYS } from "./types";
import type { WeekRange } from "./week-range";

export interface NoticeDay {
  readonly key: string;
  /** "08:00–12:00, 13:00–17:00", or "Vrij". */
  readonly hours: string;
}

/** Every day of `range`, with its planned hours. */
export function noticeDays(range: WeekRange, rows: readonly PlannedRow[]): NoticeDay[] {
  return Array.from({ length: 7 }, (_, offset) => {
    const key = addDays(range.from, offset);
    const blocks = rows.filter((row) => row.day === key);
    return {
      key,
      hours:
        blocks.length === 0
          ? t("scheduleNotice.off")
          : blocks
              .map(
                (row) =>
                  `${formatBrusselsTime(new Date(row.start_at))}–${formatBrusselsTime(new Date(row.end_at))}`,
              )
              .join(", "),
    };
  });
}

type Blocks = readonly { readonly start: string; readonly end: string }[];

const blocksText = (blocks: Blocks) =>
  blocks.map(({ start, end }) => `${start}–${end}`).join(", ");

/** What one saved version planned: a line per working day, or the one day it is about. */
export function versionLines(version: {
  readonly valid_from: string;
  readonly day_change: boolean;
  readonly pattern: SchedulePattern;
}): string[] {
  if (version.day_change) {
    const day = version.pattern.exceptions?.find(
      ({ date }) => date === version.valid_from,
    );
    return [
      day && day.blocks.length > 0 ? blocksText(day.blocks) : t("scheduleNotice.off"),
    ];
  }
  const lines = SCHEDULE_DAY_KEYS.flatMap((day) => {
    const blocks = version.pattern[day] ?? [];
    return blocks.length === 0
      ? []
      : [`${t(`schedule.dayHeading.${day}`)} ${blocksText(blocks)}`];
  });
  return lines.length === 0 ? [t("scheduleNotice.noHours")] : lines;
}
