/**
 * Pure formatting helpers for the clock UI, extracted so they're unit
 * testable without a DOM (root vitest config runs in a `node` environment).
 */
import { t } from "@cloxa/i18n";

import { clockSpanMs, type ShiftState } from "@cloxa/domain";
import type { StatusTone } from "../ui/StatusLine";

/**
 * "3 u 12 min", "8 u" (no zero minutes) or "30 min" (no zero hours), never
 * negative. A zero duration reads as "0 min", not "". Worked time is already in
 * whole minutes (`@cloxa/domain`); only other durations (a delay) lose seconds here.
 */
export function formatDurationMs(durationMs: number): string {
  const totalMinutes = Math.max(0, Math.floor(durationMs / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours > 0 && minutes > 0) {
    return `${hours} ${t("status.elapsedHours")} ${minutes} ${t("status.elapsedMinutes")}`;
  }

  if (hours > 0) {
    return `${hours} ${t("status.elapsedHours")}`;
  }

  return `${minutes} ${t("status.elapsedMinutes")}`;
}

/** The time between two clock times as they are shown, in the same style. */
export function formatElapsed(sinceMs: number, nowMs: number): string {
  return formatDurationMs(clockSpanMs(sinceMs, nowMs));
}

/** Colour tone for the big status indicator. */
export function statusTone(state: ShiftState): StatusTone {
  if (state === "working") return "working";
  if (state === "on_break") return "break";
  return "off";
}

/** The single word next to the status dot, e.g. "Aan het werk". */
export function statusWord(state: ShiftState): string {
  if (state === "working") return t("status.workingLabel");
  if (state === "on_break") return t("status.breakLabel");
  return t("status.offLabel");
}
