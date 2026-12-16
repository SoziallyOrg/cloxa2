import { t } from "@cloxa/i18n";

import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import { Skeleton, SkeletonRegion } from "@/components/ui/Skeleton";
import { TaskSection } from "@/components/ui/TaskCards";

/** One task card: icon tile, title and a line (the same box as `TaskCard`). */
function SkeletonTaskCard() {
  return (
    <div className="flex min-h-[4.5rem] items-start gap-4 rounded-card bg-card p-4 shadow-card">
      <Skeleton className="size-11 shrink-0 rounded-control" />
      <span className="flex min-w-0 flex-1 flex-col gap-2 pt-0.5">
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-3.5 w-4/5" />
      </span>
    </div>
  );
}

/** Meer while it loads: the named task groups (the real headings) with their cards. */
export default function MoreLoading() {
  return (
    <PageContent>
      <NavBar title={t("manageMore.heading")} />
      <SkeletonRegion className="flex flex-col gap-8 px-gutter pb-10 md:px-gutter-desktop">
        <TaskSection heading={t("manageMore.sectionHours")}>
          <SkeletonTaskCard />
          <SkeletonTaskCard />
        </TaskSection>
        <TaskSection heading={t("manageMore.sectionOrganisation")}>
          <SkeletonTaskCard />
          <SkeletonTaskCard />
          <SkeletonTaskCard />
          <SkeletonTaskCard />
        </TaskSection>
        <TaskSection heading={t("manageMore.sectionDocuments")}>
          <SkeletonTaskCard />
          <SkeletonTaskCard />
        </TaskSection>
      </SkeletonRegion>
    </PageContent>
  );
}
