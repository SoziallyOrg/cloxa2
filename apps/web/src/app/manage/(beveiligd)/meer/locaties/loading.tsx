import { t } from "@cloxa/i18n";

import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import {
  SkeletonAction,
  SkeletonList,
  SkeletonRegion,
  SkeletonText,
} from "@/components/ui/Skeleton";

/** Locations while they load: the intro and the location rows. */
export default function SitesLoading() {
  return (
    <PageContent>
      <NavBar
        title={t("manageSites.heading")}
        back={{ href: "/manage/meer", label: t("manageMore.heading") }}
        trailing={<SkeletonAction />}
      />
      <SkeletonRegion className="flex flex-col gap-7 px-gutter pb-10 md:px-gutter-desktop">
        <SkeletonText lines={2} className="-mt-2 max-w-readable" />
        <div className="max-w-readable">
          <SkeletonList rows={4} value />
        </div>
      </SkeletonRegion>
    </PageContent>
  );
}
