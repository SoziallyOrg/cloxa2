import { t } from "@cloxa/i18n";

import { cx } from "@/components/ui/cx";
import { NavBar } from "@/components/ui/NavBar";
import { SECTION_PAIRS } from "@/components/ui/page-columns";
import { PageContent } from "@/components/ui/PageContent";
import { Skeleton, SkeletonRegion, SkeletonTaskCard } from "@/components/ui/Skeleton";
import { TaskSection } from "@/components/ui/TaskCards";

/** Ik while it loads: the account card and the other sections, like the page. */
export default function SettingsLoading() {
  return (
    <PageContent>
      <NavBar title={t("bottomNav.me")} />
      <SkeletonRegion
        className={cx(SECTION_PAIRS, "px-gutter pb-10 md:px-gutter-desktop")}
      >
        <TaskSection heading={t("employeeSettings.sectionAccount")}>
          <div className="flex items-center gap-4 rounded-card bg-card p-4 shadow-card">
            <Skeleton className="size-14 shrink-0 rounded-clock" />
            <Skeleton className="h-6 w-40" />
          </div>
        </TaskSection>
        <TaskSection heading={t("employeeSettings.sectionSecurity")}>
          <SkeletonTaskCard lines={2} />
        </TaskSection>
        <TaskSection
          heading={t("employeeSettings.sectionData")}
          footer={t("myData.intro")}
        >
          <SkeletonTaskCard lines={2} />
          <SkeletonTaskCard lines={2} />
        </TaskSection>
        <section className="flex flex-col gap-3">
          <h2 className="text-headline">{t("employeeSettings.sectionSessions")}</h2>
          <Skeleton className="h-control w-32 rounded-control" />
        </section>
      </SkeletonRegion>
    </PageContent>
  );
}
