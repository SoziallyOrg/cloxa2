import { PageContent } from "@/components/ui/PageContent";
import {
  Skeleton,
  SkeletonList,
  SkeletonRegion,
  SkeletonTitle,
} from "@/components/ui/Skeleton";

/** The schedule editor while it loads: the weekly total, the weekday chips and the day blocks. */
export default function ScheduleLoading() {
  return (
    <PageContent>
      <SkeletonRegion>
        <SkeletonTitle back />
        <div className="flex flex-col gap-7 px-gutter pb-10 md:px-gutter-desktop">
          <div className="flex flex-col gap-8">
            <section className="flex flex-col gap-1.5 px-4">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-10 w-28" />
              <Skeleton className="h-4 w-20" />
            </section>
            <section className="flex flex-col gap-2">
              <Skeleton className="mx-4 h-4 w-40" />
              <div className="flex flex-wrap gap-2">
                {Array.from({ length: 7 }, (_, day) => (
                  <Skeleton key={day} className="h-touch-target w-16 rounded-control" />
                ))}
              </div>
            </section>
            <SkeletonList rows={2} header />
            <SkeletonList rows={1} header />
          </div>
          <SkeletonList rows={2} header subtitle />
        </div>
      </SkeletonRegion>
    </PageContent>
  );
}
