import { t } from "@cloxa/i18n";

import { cx } from "@/components/ui/cx";
import { CARD, TASK_GRID } from "@/components/ui/page-columns";
import { PageContent } from "@/components/ui/PageContent";
import {
  Skeleton,
  SkeletonRegion,
  SkeletonText,
  SkeletonTitle,
} from "@/components/ui/Skeleton";

/** A module's page while it loads: the card with the switch, and what the module does. */
export default function ModuleDetailLoading() {
  return (
    <PageContent>
      <SkeletonRegion>
        <SkeletonTitle back />
        <div className={cx(TASK_GRID, "gap-3! px-gutter pb-10 md:px-gutter-desktop")}>
          <div className={cx(CARD, "flex min-w-0 flex-col gap-3")}>
            <div className="flex items-start justify-between gap-4">
              <span className="flex h-[25px] flex-1 items-center">
                <Skeleton className="h-4 w-2/5" />
              </span>
              <Skeleton className="h-8 w-[72px] shrink-0 rounded-[12px]" />
            </div>
            <span className="flex h-[21px] items-center">
              <Skeleton className="h-3.5 w-3/5" />
            </span>
          </div>
          <section className={cx(CARD, "flex min-w-0 flex-col gap-1")}>
            <p className="text-body font-bold">{t("modules.detailIntro")}</p>
            <SkeletonText lines={3} />
          </section>
        </div>
      </SkeletonRegion>
    </PageContent>
  );
}
