import { t } from "@cloxa/i18n";

import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import {
  Skeleton,
  SkeletonRegion,
  SkeletonText,
  SkeletonToolbar,
} from "@/components/ui/Skeleton";

const DAYS = 7;

/**
 * Week while it loads: the week pager, the toolbar and the wide table with
 * its sticky name column, seven day columns (72px cells) and the total.
 */
export default function WeekLoading() {
  return (
    <PageContent>
      <NavBar
        title={t("manageWeek.heading")}
        subtitle={<Skeleton className="h-4 w-40" />}
      />
      <SkeletonRegion className="flex flex-col gap-5 px-gutter pb-10 md:px-gutter-desktop">
        <div className="flex flex-wrap items-center gap-3">
          <Skeleton className="h-touch-target w-24 rounded-control" />
          <Skeleton className="h-6 w-44" />
          <Skeleton className="h-touch-target w-24 rounded-control" />
        </div>
        <SkeletonText lines={1} className="max-w-readable" />
        <SkeletonToolbar search={false} filters={false} />
        <div className="overflow-x-auto rounded-card bg-card shadow-card">
          <table className="w-full min-w-[56rem] border-collapse text-left">
            <thead>
              <tr className="border-b border-line">
                <th
                  scope="col"
                  className="sticky left-0 z-10 bg-card px-4 py-3 text-caption whitespace-nowrap text-ink-2"
                >
                  {t("manageWeek.personColumn")}
                </th>
                {Array.from({ length: DAYS }, (_, day) => (
                  <th key={day} scope="col" className="px-2 py-3 text-caption">
                    <Skeleton className="h-4 w-14" />
                  </th>
                ))}
                <th
                  scope="col"
                  className="px-4 py-3 text-caption whitespace-nowrap text-ink-2"
                >
                  {t("manageWeek.totalColumn")}
                </th>
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: 8 }, (_, row) => (
                <tr key={row} className="border-t border-line align-top">
                  <th
                    scope="row"
                    className="sticky left-0 z-10 bg-card px-4 py-3 text-body font-bold"
                  >
                    <span className="flex min-h-touch-target items-center">
                      <Skeleton className="h-4 w-28" />
                    </span>
                  </th>
                  {Array.from({ length: DAYS }, (_, day) => (
                    <td key={day} className="p-1">
                      <div className="flex min-h-[4.5rem] flex-col gap-1.5 px-2 py-2">
                        <Skeleton className="h-4 w-16" />
                        <Skeleton className="h-3 w-12" />
                      </div>
                    </td>
                  ))}
                  <td className="px-4 py-3">
                    <span className="flex flex-col items-start gap-1.5">
                      <Skeleton className="h-4 w-14" />
                      <Skeleton className="h-3 w-20" />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-col gap-1">
          {[0, 1, 2, 3, 4].map((line) => (
            <Skeleton key={line} className="my-[3px] h-[15px] w-1/2 max-w-md" />
          ))}
        </div>
      </SkeletonRegion>
    </PageContent>
  );
}
