import Link from "next/link";
import type { Route } from "next";

import { t } from "@cloxa/i18n";

import { buttonClassName } from "../ui/Button";

export interface WeekSwitcherProps {
  /** The range being shown, e.g. "28 sep – 4 okt". */
  label: string;
  previousHref: string;
  /** `null` on the current week: there is nothing newer to show. */
  nextHref: string | null;
  /** Set when an older week is shown: a way back to this week. */
  currentHref: string | null;
}

/**
 * The week shown with plain buttons: "Vorige week", the date range, "Volgende
 * week" and "Deze week". Same look as the manager's Week page.
 */
export function WeekSwitcher({
  label,
  previousHref,
  nextHref,
  currentHref,
}: WeekSwitcherProps) {
  return (
    <nav
      aria-label={t("hours.weekSwitcherLabel")}
      className="flex flex-wrap items-center gap-3"
    >
      <Link href={previousHref as Route} className={buttonClassName("secondary", "sm")}>
        {t("hours.weekPrevious")}
      </Link>
      <p className="text-headline tabular-nums" aria-live="polite">
        {label}
      </p>
      {nextHref ? (
        <Link href={nextHref as Route} className={buttonClassName("secondary", "sm")}>
          {t("hours.weekNext")}
        </Link>
      ) : null}
      {currentHref ? (
        <Link href={currentHref as Route} className={buttonClassName("plain", "sm")}>
          {t("hours.weekCurrent")}
        </Link>
      ) : null}
    </nav>
  );
}
