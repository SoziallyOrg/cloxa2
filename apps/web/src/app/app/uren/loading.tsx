import { t } from "@cloxa/i18n";

import {
  HOURS_HEAD_CELL,
  HOURS_LG_COLUMNS,
  HOURS_ROW_GRID,
} from "@/components/employee/hours-layout";
import { cx } from "@/components/ui/cx";
import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import {
  Skeleton,
  SkeletonList,
  SkeletonPanel,
  SkeletonRegion,
} from "@/components/ui/Skeleton";
import { SkeletonSidePanel } from "@/components/ui/SkeletonSidePanel";

const DAY_CELLS = ["w-14", "w-16", "w-14", "w-12", "w-16", "w-12"];

/**
 * Mijn uren while it loads: the week controls, the total card, the seven day
 * rows (the table's columns from 1024px) and the schedule, with the docked
 * detail column beside it.
 */
export default function HoursLoading() {
  return (
    <PageContent>
      <NavBar title={t("hours.heading")} refresh />
      <SkeletonRegion className="flex flex-col gap-7 px-gutter pb-10 md:px-gutter-desktop">
        <div className="flex flex-wrap items-center gap-3">
          <Skeleton className="h-touch-target w-24 rounded-control" />
          <Skeleton className="h-6 w-44" />
          <Skeleton className="h-touch-target w-24 rounded-control" />
        </div>
        <section className="flex flex-wrap items-end justify-between gap-4 rounded-card bg-card p-5 shadow-card">
          <div className="flex flex-col gap-1">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="mt-1 h-10 w-28" />
          </div>
          <div className="flex flex-col items-end gap-2">
            <Skeleton className="h-6 w-20 rounded-control" />
            <Skeleton className="h-4 w-32" />
          </div>
        </section>
        <div>
          <div
            aria-hidden="true"
            className={cx("hidden px-4 pb-2 lg:grid lg:gap-x-3", HOURS_LG_COLUMNS)}
          >
            {(
              [
                "hours.colDay",
                "hours.colStart",
                "hours.colEnd",
                "hours.colPause",
                "hours.colWorked",
                "hours.colPlanned",
                "hours.colStatus",
              ] as const
            ).map((key) => (
              <span key={key} className={HOURS_HEAD_CELL}>
                {t(key)}
              </span>
            ))}
          </div>
          <ul className="flex flex-col gap-2 lg:gap-1">
            {Array.from({ length: 7 }, (_, day) => (
              <li
                key={day}
                className={cx(
                  HOURS_ROW_GRID,
                  "rounded-control bg-card px-4 py-3 shadow-card",
                )}
              >
                <Skeleton className="h-5 w-24" />
                <Skeleton className="h-5 w-14 justify-self-end lg:hidden" />
                <Skeleton className="h-4 w-32 lg:hidden" />
                <Skeleton className="col-span-2 h-2.5 rounded-full lg:hidden" />
                {DAY_CELLS.map((width, cell) => (
                  <Skeleton key={cell} className={cx("hidden h-5 lg:block", width)} />
                ))}
              </li>
            ))}
          </ul>
        </div>
        <div className="flex flex-col gap-7 lg:max-w-readable">
          <section className="flex flex-col gap-3">
            <h2 className="px-1 text-title-3">{t("schedule.myScheduleHeading")}</h2>
            <SkeletonList rows={3} header subtitle value />
          </section>
          <Skeleton className="h-touch-target w-48 rounded-control" />
        </div>
      </SkeletonRegion>
      <SkeletonSidePanel>
        <SkeletonRegion>
          <SkeletonPanel tabs={false} cards={1} />
        </SkeletonRegion>
      </SkeletonSidePanel>
    </PageContent>
  );
}
