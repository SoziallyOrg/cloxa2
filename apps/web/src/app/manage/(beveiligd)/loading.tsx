import { t } from "@cloxa/i18n";

import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import {
  Skeleton,
  SkeletonAction,
  SkeletonPanel,
  SkeletonRegion,
  SkeletonStatBlocks,
  SkeletonTimeline,
} from "@/components/ui/Skeleton";
import { SkeletonSidePanel } from "@/components/ui/SkeletonSidePanel";

/**
 * Vandaag while it loads: the title row, the four status blocks and the day
 * timeline (the card from 768px, grouped cards below), with the docked
 * requests panel beside it.
 */
export default function TodayLoading() {
  return (
    <PageContent>
      <NavBar
        title={t("manageToday.heading")}
        refresh
        subtitle={<Skeleton className="h-4 w-44" />}
        trailing={
          <>
            <SkeletonAction className="w-[172px] md:w-[232px]" />
            <SkeletonAction className="w-[126px] xl:hidden" />
            <span className="hidden items-center gap-2 md:flex">
              <SkeletonAction className="w-[156px]" />
              <SkeletonAction className="w-[243px]" />
            </span>
          </>
        }
      />
      <SkeletonRegion className="@container flex flex-col gap-5 px-gutter pb-10 md:px-gutter-desktop">
        <SkeletonStatBlocks />
        <SkeletonTimeline title={t("manageToday.timelineTitle")} />
      </SkeletonRegion>
      <SkeletonSidePanel>
        <SkeletonRegion>
          <SkeletonPanel />
        </SkeletonRegion>
      </SkeletonSidePanel>
    </PageContent>
  );
}
