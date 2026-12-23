"use client";

import type { Route } from "next";
import Link, { useLinkStatus } from "next/link";
import { ArrowLeft, ArrowRight, type LucideIcon } from "lucide-react";

import { t, type CatalogKey } from "@cloxa/i18n";

import { ActivityIndicator } from "./ActivityIndicator";
import { buttonClassName } from "./Button";
import { cx } from "./cx";

const WORDS = {
  week: {
    pager: "hours.weekSwitcherLabel",
    previous: "hours.weekPrevious",
    next: "hours.weekNext",
    current: "hours.weekCurrent",
  },
  fortnight: {
    pager: "manageWeek.pagePagerLabel",
    previous: "manageWeek.pagePrevious",
    next: "manageWeek.pageNext",
    current: "manageWeek.pageCurrent",
  },
} as const satisfies Record<
  string,
  Record<"pager" | "previous" | "next" | "current", CatalogKey>
>;

export interface WeekPagerProps {
  /** What one step is: a week, or the 14 days of an employee's page. */
  period?: keyof typeof WORDS;
  /** Only the arrows, at every width: for a pager in a half-width column. */
  compact?: boolean;
  /** The days shown, e.g. "14 – 20 dec". */
  label: string;
  /** `null` when there is nothing older or newer to show. */
  previousHref: string | null;
  nextHref: string | null;
  /** Set when an older period is shown: the way back to now. */
  currentHref: string | null;
}

/**
 * Earlier and later, the dates, and the way back to now, on one row on every
 * screen. The two buttons never move or disappear, so going back a few weeks is
 * clicking the same spot. Phones show only the arrows.
 */
export function WeekPager({
  period = "week",
  compact = false,
  label,
  previousHref,
  nextHref,
  currentHref,
}: WeekPagerProps) {
  const words = WORDS[period];
  return (
    <nav
      aria-label={t(words.pager)}
      className="flex flex-wrap items-center gap-x-4 gap-y-2"
    >
      <div className="flex gap-2">
        <Step
          href={previousHref}
          icon={ArrowLeft}
          text={t(words.previous)}
          compact={compact}
        />
        <Step
          href={nextHref}
          icon={ArrowRight}
          text={t(words.next)}
          compact={compact}
          after
        />
      </div>
      <p className="text-headline whitespace-nowrap tabular-nums" aria-live="polite">
        {label}
      </p>
      {currentHref ? (
        <Link
          href={currentHref as Route}
          scroll={false}
          className={cx(buttonClassName("plain", "sm"), "-mx-3 text-forest!")}
        >
          {t(words.current)}
        </Link>
      ) : null}
    </nav>
  );
}

function Step({
  href,
  icon,
  text,
  compact,
  after = false,
}: {
  href: string | null;
  icon: LucideIcon;
  text: string;
  compact: boolean;
  after?: boolean;
}) {
  const className = cx(
    buttonClassName("secondary", "sm"),
    "min-w-touch-target gap-2!",
    after && "flex-row-reverse",
  );
  const words = (
    <span className={cx("sr-only", !compact && "sm:not-sr-only")}>{text}</span>
  );
  if (!href) {
    return (
      <button type="button" disabled className={cx(className, "opacity-50")}>
        <Arrow icon={icon} />
        {words}
      </button>
    );
  }
  return (
    <Link href={href as Route} scroll={false} className={className}>
      <LinkArrow icon={icon} />
      {words}
    </Link>
  );
}

function Arrow({ icon: Icon }: { icon: LucideIcon }) {
  return <Icon aria-hidden="true" className="size-5 shrink-0" strokeWidth={2} />;
}

/** Turns into the loading mark while its week is on the way; same size, nothing shifts. */
function LinkArrow({ icon }: { icon: LucideIcon }) {
  const { pending } = useLinkStatus();
  return pending ? <ActivityIndicator size="sm" /> : <Arrow icon={icon} />;
}
