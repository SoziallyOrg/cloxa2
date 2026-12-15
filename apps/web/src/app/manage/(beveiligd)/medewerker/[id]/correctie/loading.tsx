import { PageContent } from "@/components/ui/PageContent";
import {
  Skeleton,
  SkeletonList,
  SkeletonRegion,
  SkeletonTitle,
} from "@/components/ui/Skeleton";

/** The correction wizard for a person while it loads: title, the steps and the choices. */
export default function ManagerCorrectionLoading() {
  return (
    <PageContent className="flex flex-1 flex-col">
      <SkeletonRegion fill>
        <SkeletonTitle back />
        <div className="flex flex-col gap-7 px-gutter pb-6 md:px-gutter-desktop lg:max-w-readable">
          <span className="flex gap-1.5 px-1">
            {[0, 1, 2].map((bar) => (
              <Skeleton key={bar} className="h-2 w-10 rounded-full" />
            ))}
          </span>
          <SkeletonList rows={3} header />
        </div>
        <div className="mt-auto px-gutter pt-2 pb-4 md:px-gutter-desktop md:pb-10 lg:max-w-readable">
          <Skeleton className="h-control w-full rounded-control" />
        </div>
      </SkeletonRegion>
    </PageContent>
  );
}
