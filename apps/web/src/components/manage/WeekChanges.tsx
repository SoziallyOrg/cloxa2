"use client";

import { useState } from "react";
import type { Route } from "next";
import Link from "next/link";
import {
  ArrowRight,
  CalendarDays,
  Check,
  History,
  PencilLine,
  type LucideIcon,
} from "lucide-react";

import { t, type CatalogKey } from "@cloxa/i18n";

import { buttonClassName } from "../ui/Button";
import { cx } from "../ui/cx";
import { EditPanel } from "../ui/EditPanel";
import { EmptyState } from "../ui/EmptyState";
import { SegmentedControl } from "../ui/SegmentedControl";

export type WeekChangeKind = "correction" | "question" | "schedule";

export interface WeekChange {
  readonly id: string;
  readonly kind: WeekChangeKind;
  readonly name: string;
  /** "di 29 dec", or "vanaf ma 4 jan" for a weekly schedule. */
  readonly day: string | null;
  readonly lines: readonly {
    readonly label: string | null;
    /** `null` when there is nothing to compare with (a schedule). */
    readonly was: string | null;
    readonly willBe: string;
  }[];
  readonly reason: string | null;
  /** "di 29 dec 14:02". */
  readonly made: string;
  /** Who made it, when that is someone of the team. */
  readonly by: string | null;
}

const KINDS: Record<
  WeekChangeKind,
  { icon: LucideIcon; tile: string; label: CatalogKey }
> = {
  correction: {
    icon: PencilLine,
    tile: "bg-break-tint text-break-ink",
    label: "manageWeek.changeCorrection",
  },
  question: {
    icon: Check,
    tile: "bg-working-tint text-forest",
    label: "manageWeek.changeQuestion",
  },
  schedule: {
    icon: CalendarDays,
    tile: "bg-fill text-ink-2",
    label: "manageWeek.changeSchedule",
  },
};

type Show = "all" | "hours" | "schedule";

/**
 * "Wijzigingen": what was changed about this week, in a panel beside the table, so
 * nobody has to look for it in the activity log. Each has its own mark and colour, and
 * the words say it too.
 */
export function WeekChanges({
  changes,
  logHref,
}: {
  changes: readonly WeekChange[];
  /** The whole activity log, for who may read it. */
  logHref: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [show, setShow] = useState<Show>("all");
  const shown = changes.filter(
    ({ kind }) => show === "all" || (kind === "schedule") === (show === "schedule"),
  );

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className={cx(buttonClassName("secondary", "sm"), "gap-2! px-4!")}
      >
        <History aria-hidden="true" className="size-5 shrink-0" strokeWidth={2} />
        {t("manageWeek.changesButton")}
        {changes.length > 0 ? (
          <span className="rounded-[8px] bg-fill px-2 text-subhead tabular-nums">
            {changes.length}
          </span>
        ) : null}
      </button>
      <EditPanel
        open={open}
        onClose={() => setOpen(false)}
        title={t("manageWeek.changesTitle")}
      >
        {changes.length === 0 ? (
          <div className="rounded-card bg-card shadow-card">
            <EmptyState
              compact
              icon={History}
              title={t("manageWeek.changesEmpty")}
              body={t("manageWeek.changesEmptyBody")}
            />
          </div>
        ) : (
          <>
            <SegmentedControl
              label={t("manageWeek.changesShow")}
              value={show}
              onValueChange={setShow}
              options={[
                { value: "all", label: t("manageWeek.changesAll") },
                { value: "hours", label: t("manageWeek.changesHours") },
                { value: "schedule", label: t("manageWeek.changesSchedule") },
              ]}
            />
            {shown.length === 0 ? (
              <p className="text-body text-ink-2">{t("manageWeek.changesNone")}</p>
            ) : (
              <ul className="flex flex-col rounded-card bg-card shadow-card [&>li~li]:border-t [&>li~li]:border-line">
                {shown.map((change) => (
                  <Change key={change.id} change={change} />
                ))}
              </ul>
            )}
          </>
        )}
        {logHref ? (
          <Link
            href={logHref as Route}
            className={cx(buttonClassName("secondary", "sm"), "self-start")}
          >
            {t("manageWeek.changesLog")}
          </Link>
        ) : null}
      </EditPanel>
    </>
  );
}

function Change({ change }: { change: WeekChange }) {
  const { icon: Icon, tile, label } = KINDS[change.kind];
  return (
    <li className="flex items-start gap-3 p-4">
      <span
        aria-hidden="true"
        className={cx(
          "flex size-10 shrink-0 items-center justify-center rounded-control",
          tile,
        )}
      >
        <Icon className="size-5" strokeWidth={2} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-body font-bold break-words">{change.name}</p>
        <p className="text-subhead text-ink-2">
          {[t(label), change.day].filter(Boolean).join(" · ")}
        </p>
        <ul className="flex flex-col gap-0.5 py-0.5">
          {change.lines.map((line, index) => (
            <li key={index} className="text-callout">
              {line.label ? `${line.label}: ` : null}
              {line.was !== null ? (
                <>
                  <span className="text-ink-2 tabular-nums">{line.was}</span>
                  <ArrowRight
                    aria-hidden="true"
                    className="mx-1.5 inline size-4 text-ink-3"
                    strokeWidth={2.25}
                  />
                  <span className="sr-only"> {t("manageWeek.changeBecomes")} </span>
                </>
              ) : null}
              <span className="font-bold tabular-nums">{line.willBe}</span>
            </li>
          ))}
        </ul>
        {change.reason ? (
          <p className="text-subhead break-words text-ink-2">
            {t("manageWeek.changeReason", { reason: change.reason })}
          </p>
        ) : null}
        <p className="text-footnote text-ink-2">
          {change.by
            ? t("manageWeek.changeMadeBy", { name: change.by, when: change.made })
            : change.made}
        </p>
      </div>
    </li>
  );
}
