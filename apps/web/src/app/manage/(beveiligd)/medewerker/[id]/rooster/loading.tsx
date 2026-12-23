import { t, type CatalogKey } from "@cloxa/i18n";

import {
  SCHEDULE_BLOCK,
  SCHEDULE_DAY,
  SCHEDULE_DAY_BLOCKS,
  SCHEDULE_DAY_HOURS,
  SCHEDULE_DAY_NAME,
  SCHEDULE_DAY_TOTAL,
  SCHEDULE_TIME_WIDTH,
} from "@/components/manage/schedule-layout";
import { cx } from "@/components/ui/cx";
import { CARD, TASK_GRID } from "@/components/ui/page-columns";
import { PageContent } from "@/components/ui/PageContent";
import {
  Skeleton,
  SkeletonList,
  SkeletonRegion,
  SkeletonTitle,
} from "@/components/ui/Skeleton";
import { SCHEDULE_DAY_KEYS, SCHEDULE_WORKDAY_KEYS } from "@/lib/schedule/types";

const TIME_BOX = cx(
  "block min-h-row rounded-control border border-field bg-card",
  SCHEDULE_TIME_WIDTH,
);

/** The schedule editor while it loads: the total, the templates, the week card, the start date. */
export default function ScheduleLoading() {
  return (
    <PageContent>
      <SkeletonRegion>
        <SkeletonTitle back subtitle />
        <div className="flex flex-col gap-6 px-gutter pb-10 md:px-gutter-desktop">
          <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
            <section className="flex flex-col gap-0.5">
              <p className="text-subhead text-ink-2">{t("schedule.weekLabel")}</p>
              <span className="flex h-10 items-center">
                <Skeleton className="h-8 w-28" />
              </span>
              <p className="text-subhead text-ink-2">{t("hours.indicative")}</p>
            </section>
            <section className="flex flex-col gap-2">
              <p className="text-subhead text-ink-2">
                {t("schedule.templatesHeading")}
              </p>
              <div className="flex flex-wrap gap-2">
                {["w-72", "w-44", "w-16", "w-72"].map((width, index) => (
                  <Skeleton
                    key={index}
                    className={cx("h-touch-target rounded-control", width)}
                  />
                ))}
              </div>
            </section>
          </div>

          <ul className="rounded-card bg-card shadow-card">
            {SCHEDULE_DAY_KEYS.map((day) => (
              <li key={day} className={SCHEDULE_DAY}>
                <p className={SCHEDULE_DAY_NAME}>
                  {t(`schedule.dayHeading.${day}` as CatalogKey)}
                </p>
                <span className={SCHEDULE_DAY_TOTAL}>
                  {SCHEDULE_WORKDAY_KEYS.includes(day) ? (
                    <Skeleton className="h-4 w-12" />
                  ) : null}
                </span>
                <div className={SCHEDULE_DAY_HOURS}>
                  <div className={SCHEDULE_DAY_BLOCKS}>
                    {SCHEDULE_WORKDAY_KEYS.includes(day) ? (
                      <div className={SCHEDULE_BLOCK}>
                        <div className="flex items-center gap-2">
                          <span className={TIME_BOX} />
                          <span className="h-0.5 w-2.5 shrink-0 rounded-full bg-line" />
                          <span className={TIME_BOX} />
                          <span className="size-touch-target shrink-0" />
                        </div>
                      </div>
                    ) : (
                      <span className="flex min-h-row items-center">
                        <Skeleton className="h-4 w-10" />
                      </span>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>

          <div className={cx(TASK_GRID, "gap-6!")}>
            <div className={cx(CARD, "flex min-w-0 flex-col gap-4")}>
              <div className="flex flex-col gap-1.5">
                <p className="text-body font-bold">{t("schedule.validFromLabel")}</p>
                <span className="block min-h-row rounded-control border border-field bg-card md:max-w-xs" />
                <p className="text-subhead text-ink-2">
                  {t("schedule.leadTimeWarning")}
                </p>
              </div>
              <Skeleton className="h-control w-full rounded-control md:max-w-xs" />
            </div>
            <div className={CARD}>
              <SkeletonList rows={2} header subtitle />
            </div>
          </div>
        </div>
      </SkeletonRegion>
    </PageContent>
  );
}
