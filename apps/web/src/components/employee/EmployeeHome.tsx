import type { ReactNode } from "react";
import Link from "next/link";

import { CalendarDays, ChevronRight, MapPin } from "lucide-react";

import type { Shift, ShiftState } from "@cloxa/domain";
import { t } from "@cloxa/i18n";

import { cx } from "../ui/cx";
import { EmptyState } from "../ui/EmptyState";
import {
  ClockActions,
  type ClockActionCallback,
  type StartChoice,
} from "../clock/ClockActions";
import { type PendingClockAction, type PlannedDay } from "../clock/clock-face";
import { formatBarTime } from "../clock/clock-bar";
import { klokHero, type HeroRow } from "../clock/klok-hero";
import { brusselsWeekRange } from "../clock/week-total";
import { ForgottenClockOut } from "./ForgottenClockOut";
import { GROUP_LABEL, WHITE_ROW } from "./home-layout";
import { StatusHero } from "./StatusHero";

/** One registration in "Laatste registraties", formatted on the server. */
export interface LatestEvent {
  readonly key: string;
  /** "Begonnen met werken". */
  readonly label: string;
  /** "08:02", or "ma 28 sep 08:02" for an earlier day. */
  readonly when: string;
}

/** This week's indicative figures, for the desktop column. */
export interface WeekFacts {
  /** Net worked time of the closed shifts this week; the open shift is added live. */
  readonly closedWorkedMs: number;
  /** Planned working time this week, or `null` when no schedule is known. */
  readonly plannedMs: number | null;
}

export interface EmployeeHomeProps {
  shiftState: ShiftState;
  since: number | null;
  now: number;
  todayShifts: readonly Shift[];
  /** Clock actions still queued on the device, oldest first. */
  pending?: readonly PendingClockAction[];
  /** Today's schedule, or `null` when nothing is planned. */
  planned?: PlannedDay | null;
  /** The site's name, only when the person has more than one. */
  siteName?: string | null;
  week?: WeekFacts | null;
  latest?: readonly LatestEvent[];
  onStartWork: ClockActionCallback;
  /** Telework: the answers to "Waar werk je vandaag?", instead of one "Start werk". */
  startChoices?: readonly StartChoice[];
  onStopWork: ClockActionCallback;
  onStartBreak: ClockActionCallback;
  onStopBreak: ClockActionCallback;
  /** Long open shift: stop now, then send the real end time. */
  onForgottenStop?: ClockActionCallback;
  /** Under the hero: the offline banner and sync messages, if any. */
  notice?: ReactNode;
  /** Also under the hero: what is new from the manager, with its own spacing. */
  news?: ReactNode;
  /** Right above the buttons: what went wrong with the last press. */
  error?: ReactNode;
  /** Disables the clock buttons, e.g. while offline. */
  actionsDisabled?: boolean;
}

function FactRows({ rows }: { rows: readonly HeroRow[] }) {
  return (
    <ul className="flex flex-col gap-2">
      {rows.map((row) => (
        <li key={row.key} className={WHITE_ROW}>
          <span className="text-body">{row.label}</span>
          <span className="text-right text-body font-bold whitespace-nowrap tabular-nums">
            {row.value}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * "Andere locatie" for people with more than one site: a link to the picker
 * while off, and why it's not there while working (never a switch mid-shift;
 * `chooseSiteAction` refuses it too).
 */
function SiteSwitch({ shiftState }: { shiftState: ShiftState }) {
  if (shiftState !== "off") {
    return (
      <p className="px-1 pt-2 text-subhead text-ink-2">
        {t("sitePicker.changeBlocked")}
      </p>
    );
  }
  return (
    <Link
      href="/app?locatie=kiezen"
      className={cx(
        WHITE_ROW,
        "focus-ring mt-2 font-semibold text-forest pressable active:bg-pressed",
      )}
    >
      <span className="flex items-center gap-3">
        <MapPin aria-hidden="true" className="size-5 shrink-0" strokeWidth={2} />
        <span className="text-body">{t("sitePicker.change")}</span>
      </span>
      <ChevronRight
        aria-hidden="true"
        className="size-5 shrink-0 text-ink-3"
        strokeWidth={2.5}
      />
    </Link>
  );
}

/**
 * Klok: the status hero (colour = status, the ring is the timer, the clock
 * buttons under it) and "Vandaag" as white rows. On desktop the hero is a
 * card in a ~420px column and the other column holds today's facts, this
 * week's indicative totals and the latest registrations.
 */
export function EmployeeHome({
  shiftState,
  since,
  now,
  todayShifts,
  pending = [],
  planned = null,
  siteName = null,
  week = null,
  latest = [],
  onStartWork,
  startChoices,
  onStopWork,
  onStartBreak,
  onStopBreak,
  onForgottenStop,
  notice,
  news,
  error,
  actionsDisabled = false,
}: EmployeeHomeProps) {
  const hero = klokHero({
    state: shiftState,
    since,
    now,
    todayShifts,
    pending,
    planned,
    siteName,
  });

  // A night shift from last week still running belongs to the week it started in.
  const startedThisWeek = since !== null && since >= brusselsWeekRange(now).start;
  const weekWorked = week
    ? week.closedWorkedMs + (startedThisWeek ? hero.liveWorkedMs : 0)
    : null;

  return (
    <div className="flex flex-1 flex-col lg:grid lg:grid-cols-[360px_minmax(0,1fr)] lg:content-start lg:items-start lg:gap-8 lg:p-8 xl:grid-cols-[420px_minmax(0,1fr)]">
      <h1 className="sr-only">{t("app.heading")}</h1>

      <div className="flex flex-col gap-4">
        <StatusHero hero={hero}>
          {error}
          {hero.forgotten && onForgottenStop ? (
            <ForgottenClockOut
              {...hero.forgotten}
              onPress={onForgottenStop}
              disabled={actionsDisabled}
              surface={hero.surface}
            />
          ) : (
            <ClockActions
              state={shiftState}
              surface={hero.surface}
              onStartWork={onStartWork}
              {...(startChoices
                ? { startChoices, startQuestion: t("modules.telework.askTitle") }
                : {})}
              onStopWork={onStopWork}
              onStartBreak={onStartBreak}
              onStopBreak={onStopBreak}
              disabled={actionsDisabled}
              confirmStop
            />
          )}
        </StatusHero>
        {notice ? (
          <div className="flex flex-col gap-3 px-gutter lg:px-0">{notice}</div>
        ) : null}
        {news}
      </div>

      <div className="flex flex-col gap-7 px-gutter pt-6 pb-8 lg:p-0">
        <section>
          <h2 className={GROUP_LABEL}>{t("clock.todayHeading")}</h2>
          {hero.rows.length > 0 ? (
            <FactRows rows={hero.rows} />
          ) : (
            <div className="rounded-card bg-card shadow-card">
              <EmptyState
                icon={CalendarDays}
                title={t("clock.nothingPlannedTitle")}
                body={t("clock.nothingPlannedBody")}
              />
            </div>
          )}
          {siteName ? <SiteSwitch shiftState={shiftState} /> : null}
        </section>

        {week && weekWorked !== null ? (
          <section className="hidden lg:block">
            <h2 className={GROUP_LABEL}>{t("clock.weekHeading")}</h2>
            <FactRows
              rows={[
                {
                  key: "worked",
                  label: t("clock.weekWorked"),
                  value: formatBarTime(weekWorked),
                },
                ...(week.plannedMs !== null
                  ? [
                      {
                        key: "planned",
                        label: t("clock.weekPlanned"),
                        value: formatBarTime(week.plannedMs),
                      },
                    ]
                  : []),
              ]}
            />
          </section>
        ) : null}

        <section className="hidden lg:block">
          <h2 className={GROUP_LABEL}>{t("clock.latestHeading")}</h2>
          {latest.length > 0 ? (
            <FactRows
              rows={latest.map((event) => ({
                key: event.key,
                label: event.label,
                value: event.when,
              }))}
            />
          ) : (
            <p className="px-1 text-body text-ink-2">{t("clock.latestEmpty")}</p>
          )}
        </section>
      </div>
    </div>
  );
}
