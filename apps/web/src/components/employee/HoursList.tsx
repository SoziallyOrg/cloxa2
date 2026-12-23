"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { Route } from "next";

import { t } from "@cloxa/i18n";

import { buttonClassName } from "../ui/Button";
import { cx } from "../ui/cx";
import { PRESSABLE_SURFACE } from "../ui/pressable";
import { RowOpen } from "../ui/RowOpen";
import { SidePanel } from "../ui/SidePanel";
import { ShiftTags } from "../clock/ShiftTags";
import { DayBar } from "./DayBar";
import {
  HOURS_COMPACT_ROW,
  HOURS_STATUS_CELL,
  HOURS_TABLE_ROW,
  HOURS_UNDER_DATE,
} from "./hours-layout";
import { HoursHead } from "./HoursHead";
import type { HoursDay } from "./hours-week";

export interface HoursListProps {
  days: readonly HoursDay[];
}

/** The quiet notes under a day's detail: "aangepast", "offline", the sync delay. */
function detailNotes(day: HoursDay): string | null {
  const notes = [
    day.edited ? t("shifts.edited") : null,
    day.offlineSkew
      ? t("hours.detailOfflineSkew", { value: day.offlineSkew })
      : day.offline
        ? t("offline.shiftBadge")
        : null,
  ].filter((note): note is string => note !== null);
  return notes.length > 0 ? notes.join(" · ") : null;
}

/**
 * The week's days: compact white rows with a mini day bar where the list is
 * narrow, a table (columns, header, selected row) where it is wide enough.
 * Choosing a day shows its detail in the side panel or in a sheet.
 */
export function HoursList({ days }: HoursListProps) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const selected = days.find((day) => day.key === selectedKey) ?? null;
  // Another week: the choice is gone, and does not come back with this one.
  if (selectedKey !== null && selected === null) setSelectedKey(null);
  const listRef = useRef<HTMLUListElement>(null);
  const previousKey = useRef<string | null>(null);

  // The detail column narrows the list, which can change its shape and hide the
  // button that had the keyboard: move on to the same day's visible one.
  useEffect(() => {
    const previous = previousKey.current;
    previousKey.current = selectedKey;
    const key = selectedKey ?? previous;
    const active = document.activeElement;
    if (key === null || !(active instanceof HTMLElement)) return;
    const hidden = active !== document.body && active.getClientRects().length === 0;
    const dropped = selectedKey === null && active === document.body;
    if (!hidden && !dropped) return;
    const buttons = listRef.current?.querySelectorAll<HTMLElement>(
      `[data-day="${key}"] button`,
    );
    Array.from(buttons ?? [])
      .find((button) => button.getClientRects().length > 0)
      ?.focus({ preventScroll: true });
  }, [selectedKey]);

  const toggle = (key: string) =>
    setSelectedKey((current) => (current === key ? null : key));

  return (
    <>
      <div className="@container">
        <HoursHead />
        <ul
          ref={listRef}
          aria-label={t("hours.tableLabel")}
          className="flex flex-col gap-2 @[43.5rem]:gap-1"
        >
          {days.map((day) => (
            <li key={day.key} data-day={day.key}>
              <CompactDay
                day={day}
                selected={selectedKey === day.key}
                onToggle={() => toggle(day.key)}
              />
              <TableDay
                day={day}
                selected={selectedKey === day.key}
                onToggle={() => toggle(day.key)}
              />
            </li>
          ))}
        </ul>
      </div>

      <SidePanel
        title={selected?.longDate ?? t("hours.heading")}
        open={selected !== null}
        onClose={() => setSelectedKey(null)}
      >
        {selected ? <DayDetail day={selected} /> : null}
      </SidePanel>
    </>
  );
}

interface DayRowProps {
  day: HoursDay;
  selected: boolean;
  onToggle: () => void;
}

const SELECTED = "lg:ring-2 lg:ring-forest lg:ring-inset";

/** The narrow row. A day with hours is one button, and says that it opens. */
function CompactDay({ day, selected, onToggle }: DayRowProps) {
  const content = (
    <>
      <span className="min-w-0 text-body font-bold">{day.date}</span>
      <span
        className={cx(
          "text-right text-body font-bold whitespace-nowrap tabular-nums",
          !day.hasShifts && "font-normal text-ink-2",
        )}
      >
        <span className="sr-only">{t("hours.colWorked")}: </span>
        {day.net}
      </span>
      <span className="col-start-1 row-start-2 text-subhead text-ink-2">
        {day.hasShifts ? (
          <ShiftTags
            range={day.range}
            edited={day.edited}
            offline={day.offline}
            home={day.home}
          />
        ) : (
          day.range
        )}
      </span>
      {day.hasShifts ? (
        <>
          {/* For the eyes: the button's name already says enough. */}
          <span
            aria-hidden="true"
            className="col-start-2 row-start-2 justify-self-end text-subhead font-semibold text-forest"
          >
            {t("ui.view")}
          </span>
          <span className="col-span-2 row-start-3">
            <DayBar
              work={day.work}
              breaks={day.breaks}
              label={t("hours.dayBarLabel")}
            />
          </span>
        </>
      ) : null}
    </>
  );

  // A day without hours has no detail to open.
  if (!day.hasShifts) {
    return (
      <div className={cx(HOURS_COMPACT_ROW, "bg-card shadow-card")}>{content}</div>
    );
  }
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-pressed={selected}
      onClick={(event) => {
        // A double click is one choice, not open and shut again.
        if (event.detail > 1) return;
        onToggle();
      }}
      className={cx(
        HOURS_COMPACT_ROW,
        "focus-ring w-full bg-card text-left shadow-card",
        PRESSABLE_SURFACE,
        selected && SELECTED,
      )}
    >
      {content}
    </button>
  );
}

/**
 * The table row. The mouse can press anywhere on it; the keyboard's way in is
 * "Bekijken" at its end.
 */
function TableDay({ day, selected, onToggle }: DayRowProps) {
  const tags = day.hasShifts ? (
    <ShiftTags
      range={day.range}
      rangeClassName="hidden"
      edited={day.edited}
      offline={day.offline}
      home={day.home}
    />
  ) : null;

  return (
    <div
      onClick={
        day.hasShifts
          ? (event) => {
              if (event.detail > 1) return;
              onToggle();
            }
          : undefined
      }
      className={cx(
        HOURS_TABLE_ROW,
        day.hasShifts && cx("cursor-pointer bg-card shadow-card", PRESSABLE_SURFACE),
        day.hasShifts && selected && SELECTED,
      )}
    >
      <span className="flex min-w-0 flex-col">
        <span className="text-body font-bold">{day.date}</span>
        <span className={cx("text-subhead text-ink-2", HOURS_UNDER_DATE)}>{tags}</span>
      </span>
      <span className="text-body tabular-nums">{day.hasShifts ? day.start : null}</span>
      <span className="text-body tabular-nums">{day.hasShifts ? day.end : null}</span>
      <span className="text-body tabular-nums">{day.hasShifts ? day.pause : null}</span>
      <span
        className={cx(
          "text-body font-bold whitespace-nowrap tabular-nums",
          !day.hasShifts && "font-normal text-ink-2",
        )}
      >
        {day.net}
      </span>
      <span className="text-body tabular-nums">{day.planned ?? t("common.none")}</span>
      <span className={cx("text-subhead text-ink-2", HOURS_STATUS_CELL)}>{tags}</span>
      <span className="flex justify-end">
        {day.hasShifts ? (
          <RowOpen
            label={t("ui.viewNamed", { name: day.date })}
            open={selected}
            onToggle={onToggle}
          />
        ) : null}
      </span>
    </div>
  );
}

function DayDetail({ day }: { day: HoursDay }) {
  const notes = detailNotes(day);
  const rows = [
    { key: "time", label: t("hours.detailTime"), value: day.range },
    { key: "pause", label: t("hours.detailPause"), value: day.pause },
    { key: "net", label: t("hours.detailNet"), value: day.net },
    ...(day.planned
      ? [{ key: "planned", label: t("hours.colPlanned"), value: day.planned }]
      : []),
  ];

  return (
    <div className="flex flex-col gap-4">
      <DayBar
        work={day.work}
        breaks={day.breaks}
        label={t("hours.dayBarLabel")}
        size="lg"
      />
      <ul className="flex flex-col gap-2">
        {rows.map((row) => (
          <li
            key={row.key}
            className="flex min-h-12 items-center justify-between gap-4 rounded-control bg-card px-4 py-2 shadow-card xl:bg-paper xl:shadow-none"
          >
            <span className="text-body">{row.label}</span>
            <span className="text-right text-body font-bold tabular-nums">
              {row.value}
            </span>
          </li>
        ))}
      </ul>
      {notes ? <p className="text-subhead text-ink-2">{notes}</p> : null}
      {(day.managerCorrections ?? []).map((note, index) => (
        <section
          key={index}
          className="flex flex-col gap-1 rounded-card border border-line bg-fill p-4"
        >
          <h3 className="text-footnote font-bold text-ink-2">
            {t("questions.managerOrigin")}
          </h3>
          <p className="text-subhead text-ink-2">
            {t("questions.managerOriginOn", { date: note.date })}
          </p>
          <p className="text-body break-words">{note.reason}</p>
        </section>
      ))}
      {day.correctionHref ? (
        <Link
          href={day.correctionHref as Route}
          className={buttonClassName("primary", "md", true)}
        >
          {t("hours.somethingWrong")}
        </Link>
      ) : null}
    </div>
  );
}
