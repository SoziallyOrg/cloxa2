"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";

import {
  formatBrusselsDate,
  formatBrusselsShortDate,
  t,
  type CatalogKey,
} from "@cloxa/i18n";
import type { SchedulePattern } from "@cloxa/db";

import { callAction } from "@/lib/actions/call";
import { formStateToPattern } from "@/lib/schedule/form-state";
import { dayMinutes, formatWeeklyHours, weeklyMinutes } from "@/lib/schedule/hours";
import { isLeadTimeShort } from "@/lib/schedule/lead-time";
import { nextWeeklyStart } from "@/lib/schedule/versions";
import {
  copyMondayToWorkdays,
  emptyTemplate,
  fullTimeTemplate,
  partTimeMorningTemplate,
} from "@/lib/schedule/templates";
import {
  MAX_BLOCKS_PER_DAY,
  SCHEDULE_DAY_KEYS,
  type ScheduleDayKey,
  type ScheduleFormBlock,
  type ScheduleFormState,
} from "@/lib/schedule/types";
import {
  validateScheduleForm,
  type ScheduleBlockErrorCode,
} from "@/lib/schedule/validate";

import { ErrorNotice } from "../ui/ActionError";
import { Button } from "../ui/Button";
import { cx } from "../ui/cx";
import { Notice } from "../ui/Notice";
import { CARD, TASK_GRID } from "../ui/page-columns";
import { inputClassName } from "../ui/TextInput";
import {
  SCHEDULE_BLOCK,
  SCHEDULE_DAY,
  SCHEDULE_DAY_BLOCKS,
  SCHEDULE_DAY_HOURS,
  SCHEDULE_DAY_NAME,
  SCHEDULE_DAY_TOTAL,
  SCHEDULE_TIME_WIDTH,
} from "./schedule-layout";

export interface ScheduleEditorProps {
  initialForm: ScheduleFormState;
  todayKey: string;
  defaultValidFrom: string;
  /** Start date of a planned future version the form was prefilled from. */
  plannedFrom?: string | null;
  /** A first version may start in the past without confirmation. */
  hasVersions?: boolean;
  /** Start dates of the weekly schedules there are: a later one keeps counting from its own date. */
  weeklyStarts?: readonly string[];
  /** Days with their own arrangement: they stay as they are, whatever is saved here. */
  changedDays?: readonly string[];
  /** Exceptions of the base version, carried over when saving. */
  baseExceptions?: SchedulePattern["exceptions"];
  /** The versions before and after this one, beside the start date on a wide screen. */
  history?: ReactNode;
  action: (input: {
    validFrom: string;
    pattern: SchedulePattern;
  }) => Promise<{ ok: boolean; errorKey?: string }>;
}

const DAY_ERROR_KEY: Record<ScheduleBlockErrorCode, CatalogKey> = {
  tooManyBlocks: "schedule.errorTooManyBlocks",
  invalidTime: "schedule.errorInvalidTime",
  zeroLength: "schedule.errorZeroLength",
  overlap: "schedule.errorOverlap",
  afterOvernight: "schedule.errorAfterOvernight",
  overlapNextDay: "schedule.errorOverlapNextDay",
};

// Large, calm, filled: "08:00" in big tabular figures, the native picker behind it.
const TIME_INPUT = cx(inputClassName, "px-3! text-title-3 tabular-nums");

function emptyBlock(): ScheduleFormBlock {
  return { start: "09:00", end: "17:00" };
}

/** "Let op" line: a manager sees why those days differ from the week (max 3 named). */
function keptDaysNote(dates: readonly string[]): string {
  const named = dates
    .slice(0, 3)
    .map((date) => formatBrusselsShortDate(new Date(`${date}T12:00:00Z`)))
    .join(", ");
  return dates.length > 3
    ? t("schedule.exceptionNoticeMore", { days: named, count: dates.length - 3 })
    : t("schedule.exceptionNotice", { days: named });
}

/**
 * Weekly editor for `/manage/medewerker/[id]/rooster`: one card with a line per
 * weekday (its blocks, 0–3, and its hours), so the whole week can be seen at once on a
 * wide screen; under it from when it counts. Validates with the same rules the
 * database enforces (`lib/schedule/validate`) before calling the bound
 * `rpc_set_schedule` server action.
 */
export function ScheduleEditor({
  initialForm,
  todayKey,
  defaultValidFrom,
  plannedFrom = null,
  hasVersions = false,
  weeklyStarts = [],
  changedDays = [],
  baseExceptions,
  history,
  action,
}: ScheduleEditorProps) {
  const router = useRouter();
  const [form, setForm] = useState<ScheduleFormState>(initialForm);
  const [validFrom, setValidFrom] = useState(defaultValidFrom);
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  // Days with their own day arrangement that the saved version carries over.
  const [keptDays, setKeptDays] = useState<readonly string[]>([]);
  const [confirmingPast, setConfirmingPast] = useState(false);

  const dayErrors = useMemo(() => validateScheduleForm(form), [form]);
  const totalMinutes = useMemo(() => weeklyMinutes(form), [form]);
  const leadTimeShort = useMemo(
    () => isLeadTimeShort(todayKey, validFrom),
    [todayKey, validFrom],
  );
  const isPastDate = hasVersions && validFrom !== "" && validFrom < todayKey;
  const nextStart = validFrom === "" ? null : nextWeeklyStart(weeklyStarts, validFrom);
  const hasErrors = Object.keys(dayErrors).length > 0;

  function updateDay(day: ScheduleDayKey, blocks: readonly ScheduleFormBlock[]) {
    setForm((current) => ({ ...current, [day]: blocks }));
    setSaved(false);
  }

  function updateBlock(
    day: ScheduleDayKey,
    index: number,
    field: "start" | "end",
    value: string,
  ) {
    updateDay(
      day,
      form[day].map((block, blockIndex) =>
        blockIndex === index ? { ...block, [field]: value } : block,
      ),
    );
  }

  /**
   * The button pressed can disappear with the change (the last block, a full day): the
   * keyboard then goes on in the same day instead of at the top of the page.
   */
  function keepFocusIn(row: Element | null, selector: string) {
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return;
      row?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
    });
  }

  function applyTemplate(template: () => ScheduleFormState) {
    setForm(template());
    setSaved(false);
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (hasErrors) return;
    // Backdating changes days that are already over: ask first, every time.
    if (isPastDate) {
      setConfirmingPast(true);
      return;
    }
    void save();
  }

  async function save() {
    setConfirmingPast(false);
    if (hasErrors) return;
    setSubmitting(true);
    setErrorKey(null);
    const pattern = formStateToPattern(form, { baseExceptions, validFrom });
    const call = await callAction(
      () => action({ validFrom, pattern }),
      "schedule.errorGeneric",
    );
    setSubmitting(false);

    const result = call.ok ? call.value : call;
    if (!result.ok) {
      setErrorKey(result.errorKey ?? "schedule.errorGeneric");
      return;
    }
    // Until the next weekly schedule: what comes after that is not about this one.
    setKeptDays(
      changedDays.filter(
        (day) => day >= validFrom && (nextStart === null || day < nextStart),
      ),
    );
    setSaved(true);
    router.refresh();
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-6">
      {plannedFrom ? (
        <Notice tone="info" autoFocus={false}>
          {t("schedule.plannedNotice", {
            date: formatBrusselsDate(new Date(`${plannedFrom}T12:00:00Z`)),
          })}{" "}
          {t("schedule.plannedNoticeDetail")}
        </Notice>
      ) : null}

      <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
        <section aria-live="polite" className="flex flex-col gap-0.5">
          <p className="text-subhead text-ink-2">{t("schedule.weekLabel")}</p>
          <p className="text-number">{formatWeeklyHours(totalMinutes)}</p>
          <p className="text-subhead text-ink-2">{t("hours.indicative")}</p>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="text-subhead text-ink-2">{t("schedule.templatesHeading")}</h2>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["schedule.templateFullTime", () => applyTemplate(fullTimeTemplate)],
                [
                  "schedule.templatePartTimeMorning",
                  () => applyTemplate(partTimeMorningTemplate),
                ],
                ["schedule.templateEmpty", () => applyTemplate(emptyTemplate)],
                [
                  "schedule.copyMondayToWorkdays",
                  () => {
                    setForm((current) => copyMondayToWorkdays(current));
                    setSaved(false);
                  },
                ],
              ] as const
            ).map(([label, onClick]) => (
              <Button
                key={label}
                type="button"
                variant="secondary"
                size="sm"
                onClick={onClick}
              >
                {t(label)}
              </Button>
            ))}
          </div>
        </section>
      </div>

      <ul className="rounded-card bg-card shadow-card">
        {SCHEDULE_DAY_KEYS.map((day) => {
          const dayName = t(`schedule.dayHeading.${day}` as CatalogKey);
          const dayError = dayErrors[day];
          const errorId = `schedule-${day}-error`;
          const blocks = form[day];
          return (
            <li key={day} data-testid={`schedule-day-${day}`} className={SCHEDULE_DAY}>
              <h2 className={SCHEDULE_DAY_NAME}>{dayName}</h2>
              <p className={SCHEDULE_DAY_TOTAL}>
                {blocks.length > 0 && !dayError
                  ? formatWeeklyHours(dayMinutes(blocks))
                  : null}
              </p>
              <div className={SCHEDULE_DAY_HOURS}>
                <div className={SCHEDULE_DAY_BLOCKS}>
                  {blocks.length === 0 ? (
                    <p className="flex min-h-row items-center text-body text-ink-2">
                      {t("schedule.dayOff")}
                    </p>
                  ) : null}
                  {blocks.map((block, index) => {
                    const overnight = block.end !== "" && block.end < block.start;
                    const number = index + 1;
                    const startId = `schedule-${day}-${index}-start`;
                    const endId = `schedule-${day}-${index}-end`;
                    return (
                      <div key={index} className={SCHEDULE_BLOCK}>
                        <div className="flex items-center gap-2">
                          <input
                            id={startId}
                            type="time"
                            aria-label={t("schedule.timeFromLabel", {
                              day: dayName,
                              number,
                            })}
                            aria-describedby={dayError ? errorId : undefined}
                            value={block.start}
                            onChange={(event) =>
                              updateBlock(day, index, "start", event.target.value)
                            }
                            className={cx(TIME_INPUT, SCHEDULE_TIME_WIDTH)}
                          />
                          <span
                            aria-hidden="true"
                            className="h-0.5 w-2.5 shrink-0 rounded-full bg-ink-3"
                          />
                          <input
                            id={endId}
                            type="time"
                            aria-label={t("schedule.timeToLabel", {
                              day: dayName,
                              number,
                            })}
                            aria-describedby={
                              dayError
                                ? errorId
                                : overnight
                                  ? `${endId}-hint`
                                  : undefined
                            }
                            value={block.end}
                            onChange={(event) =>
                              updateBlock(day, index, "end", event.target.value)
                            }
                            className={cx(TIME_INPUT, SCHEDULE_TIME_WIDTH)}
                          />
                          <button
                            type="button"
                            aria-label={t("schedule.removeBlockLabel", {
                              day: dayName,
                              number,
                            })}
                            title={t("schedule.removeBlock")}
                            onClick={(event) => {
                              keepFocusIn(
                                event.currentTarget.closest("li"),
                                "[data-add-block]",
                              );
                              updateDay(
                                day,
                                blocks.filter((_, blockIndex) => blockIndex !== index),
                              );
                            }}
                            className="focus-ring flex size-touch-target shrink-0 items-center justify-center rounded-control text-ink-2 pressable hover:bg-fill"
                          >
                            <X
                              aria-hidden="true"
                              className="size-5"
                              strokeWidth={2.25}
                            />
                          </button>
                        </div>
                        {overnight ? (
                          <p id={`${endId}-hint`} className="text-subhead text-ink-2">
                            {t("schedule.overnightHint")}
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                  {blocks.length >= MAX_BLOCKS_PER_DAY ? (
                    <p className="flex min-h-row items-center text-subhead text-ink-2">
                      {t("schedule.maxBlocksReached")}
                    </p>
                  ) : (
                    <button
                      type="button"
                      data-add-block=""
                      title={t("schedule.addBlock")}
                      onClick={(event) => {
                        keepFocusIn(
                          event.currentTarget.closest("li"),
                          `#schedule-${day}-${blocks.length}-start`,
                        );
                        updateDay(day, [...blocks, emptyBlock()]);
                      }}
                      className="focus-ring inline-flex min-h-row min-w-touch-target items-center justify-center gap-2 rounded-control px-2 text-callout font-semibold text-forest pressable hover:bg-fill"
                    >
                      <Plus
                        aria-hidden="true"
                        className="size-5 shrink-0"
                        strokeWidth={2.25}
                      />
                      {/* Two blocks and the word do not fit on one line below 1440px. */}
                      <span
                        className={
                          blocks.length > 1
                            ? "lg:sr-only min-[90rem]:not-sr-only"
                            : undefined
                        }
                      >
                        {t("schedule.addBlock")}
                      </span>
                    </button>
                  )}
                </div>
                {dayError ? (
                  <p
                    id={errorId}
                    role="alert"
                    className="text-subhead font-semibold text-danger"
                  >
                    {t(DAY_ERROR_KEY[dayError])}
                  </p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>

      <div className={cx(TASK_GRID, "gap-6!")}>
        <section className={cx(CARD, "flex min-w-0 flex-col gap-4")}>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="schedule-valid-from" className="text-body font-bold">
              {t("schedule.validFromLabel")}
            </label>
            <div className="md:max-w-xs">
              <input
                id="schedule-valid-from"
                type="date"
                value={validFrom}
                required
                aria-describedby="schedule-valid-from-hint"
                onChange={(event) => {
                  setValidFrom(event.target.value);
                  setConfirmingPast(false);
                }}
                className={TIME_INPUT}
              />
            </div>
            <div
              id="schedule-valid-from-hint"
              className="flex flex-col gap-1 text-subhead text-ink-2"
            >
              {nextStart ? (
                <p role="alert" className="font-medium text-attention">
                  {t("schedule.beforePlannedWarning", {
                    date: formatBrusselsDate(new Date(`${nextStart}T12:00:00Z`)),
                  })}
                </p>
              ) : null}
              {isPastDate ? (
                <p role="alert" className="font-medium text-attention">
                  {t("schedule.pastDateWarning")}
                </p>
              ) : null}
              {leadTimeShort ? (
                <p className="font-medium text-attention">
                  {t("schedule.leadTimeShort")}
                </p>
              ) : null}
              <p>{t("schedule.leadTimeWarning")}</p>
            </div>
          </div>
          {saved ? (
            <Notice tone="success" onDismiss={() => setSaved(false)}>
              {t("schedule.saved")}
            </Notice>
          ) : null}
          {saved && keptDays.length > 0 ? (
            <Notice tone="info" autoFocus={false}>
              {keptDaysNote(keptDays)}
            </Notice>
          ) : null}
          {confirmingPast ? (
            <Notice tone="info">
              <span className="flex flex-col gap-3">
                <span className="font-semibold">{t("schedule.pastConfirmTitle")}</span>
                <span>{t("schedule.pastConfirmBody")}</span>
                <span className="flex flex-wrap gap-2">
                  <Button type="button" onClick={() => void save()}>
                    {t("schedule.pastConfirmYes")}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setConfirmingPast(false)}
                  >
                    {t("schedule.pastConfirmNo")}
                  </Button>
                </span>
              </span>
            </Notice>
          ) : null}
          {errorKey ? (
            <ErrorNotice
              errorKey={errorKey as CatalogKey}
              onDismiss={() => setErrorKey(null)}
            />
          ) : null}
          <div className="md:max-w-xs">
            <Button type="submit" wide loading={submitting} disabled={hasErrors}>
              {t("schedule.submit")}
            </Button>
          </div>
        </section>
        {history}
      </div>
    </form>
  );
}
