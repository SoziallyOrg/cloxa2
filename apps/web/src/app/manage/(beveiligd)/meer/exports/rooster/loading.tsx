import { t } from "@cloxa/i18n";

import { ExportTabs } from "@/components/exports/ExportTabs";
import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import {
  Skeleton,
  SkeletonAction,
  SkeletonRegion,
  SkeletonToolbar,
  SkeletonWeekPager,
} from "@/components/ui/Skeleton";

/** The team's schedule while it loads: the choices, the two buttons and the table. */
export default function TeamPlanLoading() {
  return (
    <PageContent>
      <NavBar
        title={t("exports.heading")}
        subtitle={t("teamPlan.intro")}
        back={{ href: "/manage/meer", label: t("manageMore.heading"), phoneOnly: true }}
        trailing={
          <>
            <SkeletonAction />
            <SkeletonAction className="w-64" />
          </>
        }
      />
      <div className="flex flex-col gap-5 px-gutter pb-10 md:px-gutter-desktop">
        <ExportTabs current="rooster" />
        <SkeletonRegion className="flex flex-col gap-5">
          <SkeletonWeekPager />
          <SkeletonToolbar search={false} />
          <div className="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
            {Array.from({ length: 8 }, (_, row) => (
              <Skeleton key={row} className="h-5 w-full" />
            ))}
          </div>
        </SkeletonRegion>
      </div>
    </PageContent>
  );
}
