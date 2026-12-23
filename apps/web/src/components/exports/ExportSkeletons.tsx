import { t } from "@cloxa/i18n";

import {
  Skeleton,
  SkeletonList,
  SkeletonRegion,
  SkeletonSegments,
  SkeletonTable,
  SkeletonToolbar,
} from "../ui/Skeleton";

/** The export form's box: period and sites side by side from 768px, then the action. */
export function ExportFormSkeleton() {
  return (
    <SkeletonRegion className="flex max-w-4xl flex-col gap-8">
      <div className="grid gap-8 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] md:items-start">
        <div className="flex flex-col gap-3">
          <Skeleton className="mx-4 h-4 w-24" />
          {/* The period control is full width at every size, unlike the default. */}
          <SkeletonSegments className="md:w-full!" />
          <SkeletonList rows={1} />
        </div>
        <SkeletonList rows={2} header />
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
