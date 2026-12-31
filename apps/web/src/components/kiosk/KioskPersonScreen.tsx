"use client";

import type { ReactNode } from "react";

import type { KioskShiftState } from "@cloxa/db";
import { formatBrusselsLongDay, formatBrusselsTime, t } from "@cloxa/i18n";

import type { KioskDay } from "@/lib/kiosk/day";
import { firstName, type KioskClockType } from "@/lib/kiosk/machine";

import { ClockActions, type ClockSurface } from "../clock/ClockActions";
import { formatBarTime } from "../clock/clock-bar";
import { Button } from "../ui/Button";
import { cx } from "../ui/cx";
import { Notice } from "../ui/Notice";
import { KioskDayPanel, KioskNoticeCard } from "./KioskDayPanel";

/** The one number to see from a step away, in the middle of the status colour. */
function BigFigure({ value, children }: { value: string; children: ReactNode }) {
  return (
    <p>
      <span className="block text-[88px] leading-none font-extrabold tracking-[-0.05em] tabular-nums lg:text-[120px]">
        {value}
      </span>
      <span className="text-title-3 font-normal">{children}</span>
    </p>
  );
}

export interface KioskPersonScreenProps {
  name: string;
  state: KioskShiftState;
  /** The own hours; null when this tablet does not show them. */
  day: KioskDay | null;
  now: Date;
  error?: string | null;
  busy?: boolean;
  onClock: (type: KioskClockType) => Promise<boolean>;
  onBack: () => void;
}

/**
 * After the PIN: who it is, the clock buttons and, when the tablet may show them, the
 * own hours beside those. Also drawn small in the settings of a kiosk (`KioskPreview`).
 */
export function KioskPersonScreen({
  name,
  state,
  day,
  now,
  error = null,
  busy = false,
  onClock,
  onBack,
}: KioskPersonScreenProps) {
  // The block takes the person's current status colour; the words say it too.
  const surface: ClockSurface =
    state === "working" ? "forest" : state === "on_break" ? "amber" : "light";
  const status = (
    <p className="text-title-2 font-normal">
      {state === "working"
        ? t("kiosk.stateWorking")
        : state === "on_break"
          ? t("kiosk.stateBreak")
          : t("kiosk.stateOff")}
      {day?.since != null && day.notice?.kind !== "forgotten"
        ? ` ${t("clock.heroSince", { time: formatBrusselsTime(new Date(day.since)) })}`
        : null}
    </p>
  );
  return (
    <div className={cx("grid min-h-dvh", day !== null && "lg:grid-cols-[1.12fr_1fr]")}>
      <div
        className={cx(
          "flex flex-col",
          surface === "forest"
            ? "on-forest bg-forest text-white"
            : surface === "amber"
              ? "bg-break text-break-ink"
              : "bg-paper text-ink",
        )}
      >
        <div
          className={cx(
            "mx-auto flex w-full flex-1 flex-col gap-8 p-6 md:p-10",
            day === null ? "max-w-lg justify-center text-center" : "justify-between",
          )}
        >
          <div className="flex flex-col gap-1">
            <h1 className="text-large-title break-words">
              {t("kiosk.actionTitle", { name: firstName(name) })}
            </h1>
            {status}
          </div>
          {day === null ? null : day.notice?.kind === "forgotten" ? (
            <KioskNoticeCard notice={day.notice} onBreak={day.onBreak} />
          ) : day.workedMs > 0 ? (
            <BigFigure value={formatBarTime(day.workedMs)}>
              {t("kiosk.workedToday")}
            </BigFigure>
          ) : (
            // The time that "Start werk" will record.
            <BigFigure value={formatBrusselsTime(now)}>
              {formatBrusselsLongDay(now)}
            </BigFigure>
          )}
          <div className="flex flex-col gap-4">
            {error ? <Notice tone="error">{error}</Notice> : null}
            <ClockActions
              state={state}
              surface={surface}
              row={day !== null}
              disabled={busy}
              onStartWork={() => onClock("clock_in")}
              onStopWork={() => onClock("clock_out")}
              onStartBreak={() => onClock("break_start")}
              onStopBreak={() => onClock("break_end")}
            />
            <div className={cx(day !== null && "lg:hidden")}>
              <Button
                variant={surface === "forest" ? "ghost-on-forest" : "secondary"}
                size="md"
                wide
                onClick={onBack}
              >
                {t("kiosk.backToNames")}
              </Button>
            </div>
          </div>
        </div>
      </div>
      {day !== null ? (
        <div className="flex flex-col justify-between gap-6 bg-paper p-6 md:p-10">
          <KioskDayPanel day={day} />
          <div className="hidden lg:block">
            <Button variant="secondary" size="lg" onClick={onBack}>
              {t("kiosk.backToNames")}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
