import { t } from "@cloxa/i18n";

import {
  HOURS_BELOW,
  HOURS_COMPACT_ROW,
  HOURS_SCHEDULE,
  HOURS_STATUS_CELL,
  HOURS_TABLE_ROW,
} from "@/components/employee/hours-layout";
import { HoursHead } from "@/components/employee/HoursHead";
import { cx } from "@/components/ui/cx";
import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import {
  Skeleton,
  SkeletonList,
  SkeletonRegion,
  SkeletonWeekPager,
} from "@/components/ui/Skeleton";

// Start, Einde, Pauze, Gewerkt and Gepland.
const DAY_CELLS = ["w-12", "w-12", "w-12", "w-16", "w-20"];

/**
 * Mijn uren while it loads: the week pager, the total card, the seven day rows
 * (compact or a table by the list's own width, as `HoursList`) and the schedule.
 */
export default function HoursLoading() {
  return (
    <PageContent>
      <NavBar title={t("hours.heading")} refresh />
      <SkeletonRegion className="flex flex-col gap-7 px-gutter pb-10 md:px-gutter-desktop">
        <SkeletonWeekPager />
        <section className="flex flex-wrap items-end justify-between gap-4 rounded-card bg-card p-5 shadow-card">
          <div className="flex flex-col gap-1">
            <span className="flex h-[21px] items-center">
              <Skeleton className="h-4 w-32" />
            </span>
            <span className="flex h-10 items-center">
              <Skeleton className="h-8 w-28" />
            </span>
          </div>
          <div className="flex flex-col items-end gap-2">
            <Skeleton className="h-[26px] w-20 rounded-control" />
            <span className="flex h-[21px] items-center">
              <Skeleton className="h-4 w-32" />
            </span>
          </div>
        </section>
        <div className="@container">
          <HoursHead />
          <ul className="flex flex-col gap-2 @[43.5rem]:gap-1">
            {Array.from({ length: 7 }, (_, day) => (
              <li key={day}>
                <div className={cx(HOURS_COMPACT_ROW, "bg-card shadow-card")}>
                  <span className="flex h-[25px] items-center">
                    <Skeleton className="h-5 w-24" />
                  </span>
                  <Skeleton className="h-5 w-14 justify-self-end" />
                  <span className="flex h-[21px] items-center">
                    <Skeleton className="h-4 w-28" />
                  </span>
                  <Skeleton className="h-4 w-16 justify-self-end" />
                  <Skeleton className="col-span-2 h-2.5 rounded-full" />
                </div>
                <div className={cx(HOURS_TABLE_ROW, "min-h-14 bg-card shadow-card")}>
                  <Skeleton className="h-5 w-20" />
                  {DAY_CELLS.map((width, cell) => (
                    <Skeleton key={cell} className={cx("h-5", width)} />
                  ))}
                  <span className={HOURS_STATUS_CELL} />
                  <Skeleton className="h-4 w-16 justify-self-center" />
                </div>
              </li>
            ))}
          </ul>
        </div>
        <div className="@container">
          <div className={HOURS_BELOW}>
            <section className="flex min-w-0 flex-col gap-3">
              <h2 className="px-1 text-title-3">{t("schedule.myScheduleHeading")}</h2>
              <div className={HOURS_SCHEDULE}>
                <SkeletonList rows={5} header value />
                <SkeletonList rows={5} header value />
              </div>
            </section>
            <section className="flex min-w-0 flex-col gap-3">
              <h2 className="px-1 text-title-3">{t("hours.downloadHeading")}</h2>
              <div className="flex flex-col gap-4 rounded-card bg-card p-4 shadow-card">
                <div className="flex flex-col gap-1">
                  <p className="text-subhead font-semibold text-ink-2">
                    {t("exports.selfMonthLabel")}
                  </p>
                  <span className="block min-h-touch-target rounded-control border border-field bg-card" />
                </div>
                <Skeleton className="h-touch-target w-full rounded-control" />
              </div>
            </section>
          </div>
        </div>
      </SkeletonRegion>
    </PageContent>
  );
}
