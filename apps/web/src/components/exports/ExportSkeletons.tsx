import { t } from "@cloxa/i18n";

import {
  Skeleton,
  SkeletonList,
  SkeletonRegion,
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
          <div className="flex flex-wrap gap-2">
            {[0, 1, 2].map((pick) => (
              <Skeleton key={pick} className="h-touch-target w-28 rounded-control" />
            ))}
          </div>
          <SkeletonList rows={1} subtitle />
        </div>
        <SkeletonList rows={2} header />
      </div>
      <Skeleton className="h-control w-full rounded-control md:max-w-xs" />
    </SkeletonRegion>
  );
}

/** The export history: toolbar, rows below 1024px, the table above. */
export function ExportHistorySkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <SkeletonRegion className="flex flex-col gap-5">
      <SkeletonToolbar search={false} />
      <div className="lg:hidden">
        <SkeletonList rows={Math.min(rows, 3)} header subtitle />
      </div>
      <section className="hidden flex-col gap-2 lg:flex">
        <h2 className="px-1 text-footnote font-bold text-ink-2">
          {t("exports.listHeading")}
        </h2>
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
              className: "min-w-64",
            },
          ]}
        />
      </section>
    </SkeletonRegion>
  );
}
