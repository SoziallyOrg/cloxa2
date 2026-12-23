"use client";

import type { Route } from "next";
import Link, { useLinkStatus } from "next/link";
import { ArrowLeft, ArrowRight, type LucideIcon } from "lucide-react";

import { t } from "@cloxa/i18n";

import { ActivityIndicator } from "./ActivityIndicator";
import { buttonClassName } from "./Button";
import { cx } from "./cx";

export interface WeekPagerProps {
  /** The week shown, e.g. "14 – 20 dec". */
  label: string;
  /** `null` when there is nothing older or newer to show. */
  previousHref: string | null;
  nextHref: string | null;
  /** Set when another week is shown: a way back to this week. */
  currentHref: string | null;
}

/**
 * Previous and next week, the dates, and the way back to this week, on one row
 * on every screen. The two buttons never move or disappear, so going back a few
 * weeks is clicking the same spot. Phones show only the arrows.
 */
export function WeekPager({
  label,
  previousHref,
  nextHref,
  currentHref,
}: WeekPagerProps) {
  return (
    <nav
      aria-label={t("hours.weekSwitcherLabel")}
      className="flex flex-wrap items-center gap-x-4 gap-y-2"
    >
      <div className="flex gap-2">
        <Step href={previousHref} icon={ArrowLeft} text={t("hours.weekPrevious")} />
        <Step href={nextHref} icon={ArrowRight} text={t("hours.weekNext")} after />
      </div>
      <p className="text-headline whitespace-nowrap tabular-nums" aria-live="polite">
        {label}
      </p>
      {currentHref ? (
        <Link
          href={currentHref as Route}
          scroll={false}
          className={cx(buttonClassName("plain", "sm"), "-mx-3 text-forest")}
        >
          {t("hours.weekCurrent")}
        </Link>
      ) : null}
    </nav>
  );
}

function Step({
  href,
  icon,
  text,
  after = false,
}: {
  href: string | null;
  icon: LucideIcon;
  text: string;
  after?: boolean;
}) {
  const className = cx(
    buttonClassName("secondary", "sm"),
    "min-w-touch-target gap-2",
    after && "flex-row-reverse",
  );
  const words = <span className="sr-only sm:not-sr-only">{text}</span>;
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
