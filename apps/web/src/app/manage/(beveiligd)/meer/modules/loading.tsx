import { t } from "@cloxa/i18n";

import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import { SkeletonList, SkeletonRegion } from "@/components/ui/Skeleton";

/** Modules while it loads: one group per module (switch and link), then the CIAO note. */
export default function ModulesLoading() {
  return (
    <PageContent>
      <NavBar
        title={t("modules.heading")}
        subtitle={t("modules.intro")}
        back={{ href: "/manage/meer", label: t("manageMore.heading") }}
      />
      <SkeletonRegion className="flex flex-col gap-7 px-gutter pb-10 md:px-gutter-desktop">
        {[0, 1, 2, 3, 4].map((module) => (
          <SkeletonList key={module} rows={2} subtitle value />
        ))}
        <SkeletonList rows={1} subtitle />
      </SkeletonRegion>
    </PageContent>
  );
}
