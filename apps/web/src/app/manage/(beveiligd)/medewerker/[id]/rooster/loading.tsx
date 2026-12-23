import { PageContent } from "@/components/ui/PageContent";
import {
  Skeleton,
  SkeletonList,
  SkeletonRegion,
  SkeletonTitle,
} from "@/components/ui/Skeleton";

/** The schedule editor while it loads: the weekly total, the templates, seven days, the start date. */
export default function ScheduleLoading() {
  return (
    <PageContent>
      <SkeletonRegion>
        <SkeletonTitle back subtitle />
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
                {["w-28", "w-44", "w-24", "w-52"].map((width) => (
                  <Skeleton
                    key={width}
                    className={`h-touch-target rounded-control ${width}`}
                  />
                ))}
              </div>
            </section>
            {Array.from({ length: 7 }, (_, day) => (
              <SkeletonList key={day} rows={2} header />
            ))}
            <SkeletonList rows={1} />
            <Skeleton className="h-control w-full rounded-control md:max-w-xs" />
          </div>
          <SkeletonList rows={2} header subtitle />
        </div>
      </SkeletonRegion>
    </PageContent>
  );
}
