import { t } from "@cloxa/i18n";

import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import {
  Skeleton,
  SkeletonCard,
  SkeletonPanel,
  SkeletonRegion,
  SkeletonSegments,
  SkeletonTable,
  SkeletonToolbar,
} from "@/components/ui/Skeleton";
import { SkeletonSidePanel } from "@/components/ui/SkeletonSidePanel";

/**
 * Aanvragen while it loads: the segments, the toolbar, complete cards below
 * 1024px and the table above, with the docked detail column.
 */
export default function RequestsLoading() {
  return (
    <PageContent>
      <NavBar title={t("manageVragen.heading")} refresh />
      <SkeletonRegion className="flex flex-col gap-5 px-gutter pb-10 md:px-gutter-desktop">
        <div className="max-w-readable">
          <SkeletonSegments />
        </div>
        <SkeletonToolbar search={false} selects={0} />
        <ul className="flex flex-col gap-4 lg:hidden">
          {[0, 1, 2].map((card) => (
            <li key={card}>
              <SkeletonCard>
                <Skeleton className="h-5 w-40" />
                <Skeleton className="h-4 w-56" />
                <div className="grid grid-cols-2 gap-2">
                  <Skeleton className="h-16 rounded-control" />
                  <Skeleton className="h-16 rounded-control" />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Skeleton className="h-control rounded-control" />
                  <Skeleton className="h-control rounded-control" />
                </div>
              </SkeletonCard>
            </li>
          ))}
        </ul>
        <div className="@container hidden lg:block">
          <SkeletonTable
            label={t("manageVragen.heading")}
            rows={6}
            columns={[
              { header: t("manageVragen.employeeLabel"), twoLines: true },
              { header: t("manageVragen.changeColumn"), twoLines: true },
              {
                header: t("manageVragen.reasonColumn"),
                className: "hidden @3xl:table-cell",
              },
            ]}
          />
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
