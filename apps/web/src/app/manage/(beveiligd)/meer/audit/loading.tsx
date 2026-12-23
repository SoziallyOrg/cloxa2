import { t } from "@cloxa/i18n";

import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import {
  Skeleton,
  SkeletonList,
  SkeletonRegion,
  SkeletonTable,
  SkeletonText,
  SkeletonToolbar,
} from "@/components/ui/Skeleton";

/** The activity log while it loads: intro, the check card, the toolbar, then the table (two day groups below 1024px). */
export default function AuditLoading() {
  return (
    <PageContent>
      <NavBar
        title={t("audit.heading")}
        back={{ href: "/manage/meer", label: t("manageMore.heading") }}
      />
      <SkeletonRegion className="flex flex-col gap-7 px-gutter pb-10 md:px-gutter-desktop">
        <SkeletonText lines={2} className="-mt-2 max-w-readable" />
        <div className="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card md:flex-row md:items-center md:justify-between md:gap-8">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <Skeleton className="size-6 shrink-0" />
            <span className="flex min-w-0 flex-1 flex-col gap-2">
              <Skeleton className="h-5 w-40" />
              <SkeletonText lines={2} className="max-w-readable" />
            </span>
          </div>
          <Skeleton className="h-control w-full shrink-0 rounded-control md:w-72" />
        </div>
        <SkeletonToolbar search={false} />
        <div className="hidden lg:block">
          <SkeletonTable
            label={t("audit.heading")}
            rows={10}
            columns={[
              { header: t("audit.timeColumn"), width: "w-28" },
              { header: t("audit.actorColumn") },
              { header: t("audit.actionColumn"), width: "w-3/4" },
              { header: t("audit.entityColumn") },
            ]}
          />
        </div>
        <div className="flex flex-col gap-7 lg:hidden">
          <SkeletonList rows={3} header subtitle />
          <SkeletonList rows={3} header subtitle />
        </div>
      </SkeletonRegion>
    </PageContent>
  );
}
