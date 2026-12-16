import { t } from "@cloxa/i18n";

import { TEAM_COLUMN_CLASS } from "@/components/manage/team-columns";
import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import {
  Skeleton,
  SkeletonAction,
  SkeletonList,
  SkeletonRegion,
  SkeletonSegments,
  SkeletonTable,
  SkeletonToolbar,
} from "@/components/ui/Skeleton";
import { SkeletonSidePanel } from "@/components/ui/SkeletonSidePanel";

/**
 * Team while it loads: segments, the add-person action, the toolbar and the
 * table (the page's columns, rows below 1024px), with the docked panel.
 */
export default function TeamLoading() {
  return (
    <PageContent>
      <NavBar title={t("manageTeam.heading")} refresh trailing={<SkeletonAction />} />
      <SkeletonRegion className="flex flex-col gap-5 px-gutter pb-10 md:px-gutter-desktop">
        <div className="max-w-readable">
          <SkeletonSegments />
        </div>
        <div className="max-w-readable">
          <Skeleton className="h-control w-48 rounded-control" />
        </div>
        <div className="flex flex-col gap-5">
          <SkeletonToolbar sort />
          <div className="lg:hidden">
            <SkeletonList rows={6} subtitle value />
          </div>
          <div className="@container hidden lg:block">
            <SkeletonTable
              label={t("manageTeam.heading")}
              rows={8}
              fixed
              columns={[
                {
                  header: t("manageTeam.nameLabel"),
                  sortable: true,
                  twoLines: true,
                  className: TEAM_COLUMN_CLASS.name,
                },
                {
                  header: t("manageTeam.roleLabel"),
                  className: TEAM_COLUMN_CLASS.role,
                },
                {
                  header: t("manageTeam.statuteLabel"),
                  className: TEAM_COLUMN_CLASS.statute,
                  chip: true,
                },
                {
                  header: t("manageTeam.siteColumn"),
                  className: TEAM_COLUMN_CLASS.site,
                },
                {
                  header: t("manageTeam.statusColumn"),
                  className: TEAM_COLUMN_CLASS.status,
                  chip: true,
                },
                {
                  header: t("manageTeam.lastClockColumn"),
                  sortable: true,
                  className: TEAM_COLUMN_CLASS.lastClock,
                },
                { className: TEAM_COLUMN_CLASS.actions, empty: true },
              ]}
            />
          </div>
        </div>
      </SkeletonRegion>
      <SkeletonSidePanel>
        <p className="text-callout text-ink-2">{t("manageTeam.detailHint")}</p>
      </SkeletonSidePanel>
    </PageContent>
  );
}
