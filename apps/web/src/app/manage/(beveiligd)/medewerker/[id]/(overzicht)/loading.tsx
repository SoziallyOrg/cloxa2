import { PageContent } from "@/components/ui/PageContent";
import {
  Skeleton,
  SkeletonList,
  SkeletonRegion,
  SkeletonTitle,
} from "@/components/ui/Skeleton";

/**
 * An employee while it loads: name and status, then the two columns of the
 * page (from 1280px; hours and plan first on a phone, facts and actions after).
 */
export default function EmployeeLoading() {
  return (
    <PageContent>
      <SkeletonRegion>
        <SkeletonTitle back subtitle={2} />
        <div className="grid gap-7 px-gutter pb-10 md:px-gutter-desktop xl:grid-cols-2 xl:items-start">
          <div className="order-1 flex flex-col gap-7 xl:order-2">
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <Skeleton className="ml-1 h-4 w-28" />
                <span className="flex items-center gap-2">
                  <Skeleton className="size-touch-target rounded-control" />
                  <Skeleton className="size-touch-target rounded-control" />
                  <Skeleton className="ml-2 h-5 w-28" />
                </span>
              </div>
              <SkeletonList rows={7} subtitle value />
            </div>
            <SkeletonList rows={3} header />
          </div>
          <div className="order-2 flex flex-col gap-7 xl:order-1">
            <SkeletonList rows={3} subtitle />
            <SkeletonList rows={2} icon />
            <SkeletonList rows={2} subtitle />
            <SkeletonList rows={1} icon />
          </div>
        </div>
      </SkeletonRegion>
    </PageContent>
  );
}
