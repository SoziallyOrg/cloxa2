import { t } from "@cloxa/i18n";

import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import { Skeleton, SkeletonList, SkeletonRegion } from "@/components/ui/Skeleton";

/** Instellingen while it loads: the account card and the groups, like the page. */
export default function SettingsLoading() {
  return (
    <PageContent>
      <NavBar title={t("kiosk.settingsTitle")} />
      <SkeletonRegion className="flex flex-col gap-8 px-gutter pb-10 md:px-gutter-desktop lg:max-w-readable">
        <section className="flex flex-col gap-3">
          <h2 className="text-headline">{t("employeeSettings.sectionAccount")}</h2>
          <div className="flex items-center gap-4 rounded-card bg-card p-4 shadow-card">
            <Skeleton className="size-14 shrink-0 rounded-clock" />
            <Skeleton className="h-6 w-40" />
          </div>
        </section>
        <SkeletonList rows={1} header icon subtitle value />
        <SkeletonList rows={2} header icon subtitle />
        <SkeletonList rows={2} header icon />
      </SkeletonRegion>
    </PageContent>
  );
}
