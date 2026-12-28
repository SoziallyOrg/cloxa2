import { Check } from "lucide-react";

import { clockSpanMs } from "@cloxa/domain";
import { formatBrusselsLongDay, formatBrusselsTime, t } from "@cloxa/i18n";

import type { KioskDay, KioskNotice } from "@/lib/kiosk/day";

import { formatBarTime } from "../clock/clock-bar";
import { formatDurationMs } from "../clock/format";

const time = (ms: number) => formatBrusselsTime(new Date(ms));
const day = (ms: number) => formatBrusselsLongDay(new Date(ms));

const CARD = "rounded-card bg-card px-6 py-5 text-ink shadow-card";

function Rows({
  heading,
  rows,
}: {
  heading: string;
  rows: readonly { label: string; value: string }[];
}) {
  return (
    <section className={CARD}>
      <h2 className="text-title-3">{heading}</h2>
      <dl className="mt-1 divide-y divide-line">
        {rows.map((row) => (
          <div key={row.label} className="flex justify-between gap-4 py-2.5">
            <dt className="text-body">{row.label}</dt>
            <dd className="text-right text-body font-bold tabular-nums">{row.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** What went wrong and who can fix it. The words carry it, the colour only helps. */
export function KioskNoticeCard({ notice }: { notice: KioskNotice }) {
  return (
    <section
      role="status"
      className="rounded-card bg-attention-tint px-6 py-5 text-ink"
    >
      <h2 className="text-title-3 text-danger-tint-ink">
        {notice.kind === "forgotten"
          ? t("kiosk.forgottenTitle")
          : t("kiosk.longTitle", {
              day: day(notice.start),
              value: formatBarTime(clockSpanMs(notice.start, notice.end)),
            })}
      </h2>
      <p className="mt-1 text-body">
        {notice.kind === "forgotten"
          ? t("kiosk.forgottenBody", {
              day: day(notice.since).toLowerCase(),
              time: time(notice.since),
            })
          : t("kiosk.longBody")}
      </p>
    </section>
  );
}

/** Beside the clock buttons, after the PIN: today, this week, and what needs a look. */
export function KioskDayPanel({ day: own }: { day: KioskDay }) {
  const today = [
    ...(own.startedAt === null
      ? []
      : [{ label: t("clock.rowStarted"), value: time(own.startedAt) }]),
    ...(own.startedAt === null
      ? []
      : [
          {
            label: t("clock.rowPause"),
            value: own.onBreak
              ? t("clock.rowBreakOngoing")
              : own.breakMs >= 60_000
                ? formatDurationMs(own.breakMs)
                : t("clock.rowNoBreak"),
          },
        ]),
    ...(own.stoppedAt === null
      ? []
      : [{ label: t("clock.rowStopped"), value: time(own.stoppedAt) }]),
  ];
  return (
    <div className="flex flex-col gap-4">
      {/* A forgotten stop stands beside the button that solves it (KioskScreen). */}
      {own.notice?.kind === "long" ? <KioskNoticeCard notice={own.notice} /> : null}
      {today.length > 0 ? (
        <Rows heading={t("clock.todayHeading")} rows={today} />
      ) : null}
      <Rows
        heading={t("clock.weekHeading")}
        rows={[
          { label: t("clock.weekWorked"), value: formatBarTime(own.weekMs) },
          { label: t("kiosk.weekDays"), value: String(own.weekDays) },
        ]}
      />
      {own.notice === null ? (
        <section className={`${CARD} flex items-center gap-4`}>
          <span
            aria-hidden="true"
            className="flex size-12 shrink-0 items-center justify-center rounded-control bg-lime text-forest-deep"
          >
            <Check className="size-7" strokeWidth={3} />
          </span>
          <div>
            <h2 className="text-title-3">{t("kiosk.completeTitle")}</h2>
            <p className="text-body text-ink-2">{t("kiosk.completeBody")}</p>
          </div>
        </section>
      ) : null}
    </div>
  );
}
