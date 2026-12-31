import { t } from "@cloxa/i18n";

import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import {
  Skeleton,
  SkeletonAction,
  SkeletonCard,
  SkeletonRegion,
  SkeletonToolbar,
} from "@/components/ui/Skeleton";

/** Vragen while it loads: the toolbar, then cards (two columns from 1024px) with status and Was / Wordt. */
export default function QuestionsLoading() {
  return (
    <PageContent className="flex flex-1 flex-col">
      <div className="flex flex-1 flex-col">
        <NavBar
          title={t("questions.heading")}
          refresh
          trailing={
            <span className="hidden md:inline-flex">
              <SkeletonAction className="h-control" />
            </span>
          }
        />
        <SkeletonRegion className="flex flex-col pb-10">
          <div className="flex flex-col gap-4 px-gutter pb-5 md:px-gutter-desktop">
            <SkeletonToolbar search={false} filters={false} />
          </div>
          <ul className="grid gap-3 px-gutter pb-6 md:px-gutter-desktop lg:grid-cols-2">
            {Array.from({ length: 4 }, (_, card) => (
              <li key={card} className={card > 2 ? "hidden lg:block" : undefined}>
                <SkeletonCard className="h-full">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex flex-col gap-2">
                      <Skeleton className="h-5 w-40" />
                      <Skeleton className="h-4 w-24" />
                    </div>
                    <Skeleton className="h-7 w-24 rounded-control" />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Skeleton className="h-16 rounded-control" />
                    <Skeleton className="h-16 rounded-control" />
                  </div>
                  <Skeleton className="h-5 w-4/5" />
                </SkeletonCard>
              </li>
            ))}
          </ul>
        </SkeletonRegion>
      </div>
    </PageContent>
  );
}
