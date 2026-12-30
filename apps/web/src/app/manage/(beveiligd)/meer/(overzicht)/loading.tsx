import { t } from "@cloxa/i18n";

import { AdminOnly } from "@/components/manage/ManageAccount";
import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import { Skeleton, SkeletonRegion, SkeletonTaskCard } from "@/components/ui/Skeleton";
import { TaskSection } from "@/components/ui/TaskCards";

/** Meer while it loads: the same sections and cards, more of them for owners and admins. */
export default function MoreLoading() {
  return (
    <PageContent>
      <NavBar title={t("manageMore.heading")} />
      <SkeletonRegion className="flex flex-col gap-8 px-gutter pb-10 md:px-gutter-desktop">
        <TaskSection wide heading={t("manageMore.sectionManage")}>
          <div className="md:hidden">
            <SkeletonTaskCard />
          </div>
          <AdminOnly>
            {[0, 1, 2, 3].map((card) => (
              <SkeletonTaskCard key={card} />
            ))}
          </AdminOnly>
        </TaskSection>
        <TaskSection wide heading={t("manageMore.sectionDocuments")}>
          <AdminOnly>
            <SkeletonTaskCard />
          </AdminOnly>
          <SkeletonTaskCard />
        </TaskSection>
        <section className="flex flex-col gap-3 md:hidden">
          <h2 className="text-headline">{t("manageMore.sectionSignOut")}</h2>
          <Skeleton className="h-control w-32 rounded-control" />
        </section>
      </SkeletonRegion>
    </PageContent>
  );
}
