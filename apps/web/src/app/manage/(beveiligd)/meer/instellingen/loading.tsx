import { t } from "@cloxa/i18n";

import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import { Skeleton, SkeletonList, SkeletonRegion } from "@/components/ui/Skeleton";

/** Instellingen while it loads: three numeric editors, one switch and the save action. */
export default function SettingsLoading() {
  return (
    <PageContent>
      <NavBar
        title={t("orgSettings.heading")}
        subtitle={t("orgSettings.intro")}
        back={{ href: "/manage/meer", label: t("manageMore.heading") }}
      />
      <SkeletonRegion className="flex flex-col gap-7 px-gutter pb-10 md:px-gutter-desktop">
        <SkeletonList rows={1} header subtitle value />
        <SkeletonList rows={1} header subtitle value />
        <SkeletonList rows={1} header subtitle value />
        <SkeletonList rows={1} header subtitle value />
        <Skeleton className="h-control w-40 rounded-control" />
      </SkeletonRegion>
    </PageContent>
  );
}
