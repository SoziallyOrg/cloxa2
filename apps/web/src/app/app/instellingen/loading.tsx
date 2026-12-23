import { Download, KeyRound, Lock } from "lucide-react";

import { t } from "@cloxa/i18n";

import { cx } from "@/components/ui/cx";
import { NavBar } from "@/components/ui/NavBar";
import { SECTION_PAIRS } from "@/components/ui/page-columns";
import { PageContent } from "@/components/ui/PageContent";
import { Skeleton, SkeletonRegion } from "@/components/ui/Skeleton";
import { TASK_CARD_BOX, TaskCardContent, TaskSection } from "@/components/ui/TaskCards";

/**
 * Ik while it loads: the account card and the other sections, like the page. What a
 * card says is the same for everybody, so it is there at once, at its full height; only
 * whether a PIN is set comes later.
 */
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
          <div className={TASK_CARD_BOX}>
            <TaskCardContent
              icon={KeyRound}
              title={t("kiosk.menuLink")}
              description={t("kiosk.pinSettingsIntro")}
              action={t("employeeSettings.pinAction")}
            />
          </div>
        </TaskSection>
        <TaskSection
          heading={t("employeeSettings.sectionData")}
          footer={t("myData.intro")}
        >
          <div className={TASK_CARD_BOX}>
            <TaskCardContent
              icon={Download}
              title={t("myData.download")}
              description={t("myData.format")}
              action={t("employeeSettings.downloadAction")}
            />
          </div>
          <div className={TASK_CARD_BOX}>
            <TaskCardContent
              icon={Lock}
              title={t("myData.privacyLink")}
              description={t("myData.privacyHint")}
            />
            {/* The page's "new tab" icon. */}
            <span className="size-5 shrink-0" />
          </div>
        </TaskSection>
        <section className="flex flex-col gap-3">
          <h2 className="text-headline">{t("employeeSettings.sectionSessions")}</h2>
          <Skeleton className="h-control w-32 rounded-control" />
        </section>
      </SkeletonRegion>
    </PageContent>
  );
}
