import { t } from "@cloxa/i18n";

import { SkeletonRequestsPanel } from "@/components/manage/SkeletonRequestsPanel";
import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import {
  Skeleton,
  SkeletonAction,
  SkeletonRegion,
  SkeletonStatBlocks,
  SkeletonTimeline,
} from "@/components/ui/Skeleton";

/**
 * Vandaag while it loads: the title row with its two fixed buttons, the four
 * status blocks and the day timeline (the card from 768px, grouped cards
 * below), and the side column when questions wait.
 */
export default function TodayLoading() {
  return (
    <PageContent>
      <NavBar
        title={t("manageToday.heading")}
        refresh
        subtitle={<Skeleton className="h-4 w-44" />}
        trailing={
          <span className="hidden items-center gap-2 md:flex">
            <SkeletonAction className="w-[156px]" />
            <SkeletonAction className="w-[243px]" />
          </span>
        }
      />
      <SkeletonRegion className="@container flex flex-col gap-5 px-gutter pb-10 md:px-gutter-desktop">
        <SkeletonStatBlocks />
        <SkeletonTimeline title={t("manageToday.timelineTitle")} />
      </SkeletonRegion>
      <SkeletonRequestsPanel />
    </PageContent>
  );
}
