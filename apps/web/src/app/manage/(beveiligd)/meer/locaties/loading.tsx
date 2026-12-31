import { t } from "@cloxa/i18n";

import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import {
  SkeletonAction,
  SkeletonRegion,
  SkeletonTaskCard,
} from "@/components/ui/Skeleton";
import { TaskCardList } from "@/components/ui/TaskCards";

/** Locations while they load: the intro and the location cards. */
export default function SitesLoading() {
  return (
    <PageContent>
      <NavBar
        title={t("manageSites.heading")}
        back={{ href: "/manage/meer", label: t("manageMore.heading") }}
        trailing={<SkeletonAction />}
      />
      <SkeletonRegion className="flex flex-col gap-7 px-gutter pb-10 md:px-gutter-desktop">
        <p className="-mt-2 max-w-readable text-subhead text-ink-2">
          {t("manageSites.intro")}
        </p>
        <TaskCardList label={t("manageSites.heading")}>
          {[0, 1, 2].map((site) => (
            <li key={site}>
              <SkeletonTaskCard />
            </li>
          ))}
        </TaskCardList>
      </SkeletonRegion>
    </PageContent>
  );
}
