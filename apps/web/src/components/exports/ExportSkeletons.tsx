import { t } from "@cloxa/i18n";

import { cx } from "../ui/cx";
import { CARD } from "../ui/page-columns";
import {
  Skeleton,
  SkeletonList,
  SkeletonRegion,
  SkeletonSegments,
  SkeletonTable,
  SkeletonToolbar,
} from "../ui/Skeleton";
import { EXPORT_COLUMNS, EXPORT_DATES, EXPORT_SITES } from "./export-layout";

/** The export form's card: the period, the locations and the button. */
export function ExportFormSkeleton() {
  return (
    <SkeletonRegion className={cx(CARD, "flex flex-col gap-6")}>
      <div className={EXPORT_COLUMNS}>
        <div className="flex min-w-0 flex-col gap-3">
          <h2 className="text-body font-bold">{t("exports.periodLabel")}</h2>
          {/* The period control is full width at every size, unlike the default. */}
          <SkeletonSegments className="md:w-full!" />
          <div className={EXPORT_DATES}>
            <span className="flex h-[25px] items-center">
              <Skeleton className="h-4 w-64" />
            </span>
          </div>
        </div>
        <div className="min-w-0">
          <p className="pb-1 text-body font-bold">{t("exports.sitesLabel")}</p>
          <div className={EXPORT_SITES}>
            {[0, 1].map((site) => (
              <span key={site} className="flex min-h-touch-target items-center gap-3">
                <Skeleton className="size-5 shrink-0 rounded-[4px]" />
                <Skeleton className="h-4 w-32" />
              </span>
            ))}
          </div>
        </div>
      </div>
      <Skeleton className="h-control w-full rounded-control md:max-w-xs" />
    </SkeletonRegion>
  );
}

/** The export history: heading, toolbar, and rows or the table by the list's own width. */
export function ExportHistorySkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <SkeletonRegion className="flex flex-col gap-5">
      <h2 className="text-section">{t("exports.listHeading")}</h2>
      <SkeletonToolbar search={false} />
      <div className="@container">
        <div className="@min-[57rem]:hidden">
          <SkeletonList rows={Math.min(rows, 3)} subtitle />
        </div>
        <div className="hidden @min-[57rem]:block">
          <SkeletonTable
            label={t("exports.listHeading")}
            rows={rows}
            columns={[
              { header: t("exports.periodColumn") },
              { header: t("exports.sitesColumn"), twoLines: true },
              { header: t("exports.rowsColumn"), align: "right", width: "w-8" },
              { header: t("exports.createdColumn"), twoLines: true },
              { header: t("exports.hashColumn"), twoLines: true },
              {
                header: t("exports.downloadColumn"),
                twoLines: true,
                className: "w-72",
              },
            ]}
          />
        </div>
      </div>
    </SkeletonRegion>
  );
}
