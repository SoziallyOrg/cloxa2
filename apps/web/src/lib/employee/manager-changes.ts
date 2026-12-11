/**
 * "Je leidinggevende heeft je uren aangepast": which manager corrections this
 * device still has to show, and the link and text of the "Klopt niet" answer.
 * Pure. "Unseen" is the same device-local marker as the new-answer dot
 * (`./seen`): a change decided after the newest decision looked at here.
 */
import { t } from "@cloxa/i18n";

import { hasUnseenAnswer } from "./seen";

/** One manager change to the employee's hours, as the notice shows it. */
export interface ManagerChange {
  readonly id: string;
  /** ISO instant the change was recorded (`decided_at`). */
  readonly decidedAt: string;
  /** The manager's name; null when unknown (the screen says "je leidinggevende"). */
  readonly authorName: string | null;
  /** "di 29 sep", when the change points at a day. */
  readonly dayLabel: string | null;
  /** The same day as `YYYY-MM-DD` (Brussels), to open the question on that day. */
  readonly dayKey: string | null;
  readonly reason: string | null;
  readonly changes: readonly {
    readonly typeLabel: string;
    readonly was: string;
    readonly willBe: string;
  }[];
}

/** Changes older than this are not announced on a device that never saw them. */
export const MANAGER_CHANGE_WINDOW_DAYS = 14;
/** At most this many cards on Klok; the rest is counted and left to Vragen. */
export const MANAGER_CHANGES_SHOWN = 3;

export interface UnseenManagerChanges {
  /** Newest first, at most `MANAGER_CHANGES_SHOWN`. */
  readonly shown: readonly ManagerChange[];
  /** How many more unseen ones are not shown. */
  readonly more: number;
}

/** The changes decided after `seenAt` (this device's marker), newest first. */
export function selectUnseenManagerChanges(
  changes: readonly ManagerChange[],
  seenAt: string | null,
  max: number = MANAGER_CHANGES_SHOWN,
): UnseenManagerChanges {
  const unseen = changes
    .filter((change) => hasUnseenAnswer(change.decidedAt, seenAt))
    .sort((a, b) => Date.parse(b.decidedAt) - Date.parse(a.decidedAt));
  return { shown: unseen.slice(0, max), more: Math.max(0, unseen.length - max) };
}

/**
 * The marker value that clears the shown cards: the newest one shown. Newer
 * answers stay unseen; the older ones are covered (the marker is one instant).
 */
export function seenUpTo(shown: readonly ManagerChange[]): string | null {
  let newest: string | null = null;
  for (const change of shown) {
    if (newest === null || Date.parse(change.decidedAt) > Date.parse(newest)) {
      newest = change.decidedAt;
    }
  }
  return newest;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** `n` on the new-question page: the manager change the question is about. */
export const OBJECTION_PARAM = "n";

/** The "Klopt niet" link: the new-question page on that day, tied to the change. */
export function objectionHref(change: Pick<ManagerChange, "id" | "dayKey">): string {
  const params = new URLSearchParams();
  if (change.dayKey !== null && DAY_PATTERN.test(change.dayKey)) {
    params.set("datum", change.dayKey);
  }
  if (UUID_PATTERN.test(change.id)) params.set(OBJECTION_PARAM, change.id);
  const query = params.toString();
  return query ? `/app/vragen/nieuw?${query}` : "/app/vragen/nieuw";
}

/** Reads `n` from the page's search params; anything but a uuid is nothing. */
export function parseObjectionId(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw !== undefined && UUID_PATTERN.test(raw) ? raw.toLowerCase() : null;
}

/**
 * The start of the question's reason, so the manager sees what it is about.
 * The employee may edit it. At most 280 characters (the reason limit).
 */
export function objectionReason(input: {
  dayLabel: string | null;
  authorName: string | null;
}): string {
  const author = input.authorName?.trim() || null;
  const text =
    input.dayLabel && author
      ? t("managerChange.objectionReasonDayAuthor", {
          day: input.dayLabel,
          name: author,
        })
      : input.dayLabel
        ? t("managerChange.objectionReasonDay", { day: input.dayLabel })
        : t("managerChange.objectionReason");
  return text.slice(0, 280);
}
