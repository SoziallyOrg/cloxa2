import { PageContent } from "../ui/PageContent";
import { Skeleton, SkeletonRegion, SkeletonTitle } from "../ui/Skeleton";

/**
 * The correction wizard's first screen while it loads. The back link and the
 * title are placeholders: they depend on where it was opened from and for whom.
 */
export function CorrectionSkeleton({ header = false }: { header?: boolean }) {
  return (
    <PageContent className="flex flex-1 flex-col">
      <SkeletonRegion fill>
        <SkeletonTitle back />
        <div className="flex flex-col gap-7 px-gutter pb-6 md:px-gutter-desktop lg:max-w-readable">
          <span className="flex items-center gap-3 px-1">
            <span className="flex gap-1.5">
              {[0, 1, 2].map((bar) => (
                <Skeleton key={bar} className="h-2 w-10 rounded-full" />
              ))}
            </span>
            {/* "Stap 1 van 3" sets the row's height. */}
            <span className="flex h-[21px] items-center">
              <Skeleton className="h-4 w-24" />
            </span>
          </span>
          <div className="flex flex-col">
            {header ? <Skeleton className="mb-3 ml-1 h-3.5 w-24" /> : null}
            <ul className="border-y border-line [&>li~li]:border-t [&>li~li]:border-line">
              {["w-2/5", "w-1/2", "w-3/5"].map((width) => (
                <li key={width} className="flex items-center">
                  {/* The empty choice mark of a `Row`. */}
                  <span className="ml-2 size-6 shrink-0 rounded-full border-2 border-field bg-card" />
                  <span className="ml-3 flex min-h-row flex-1 items-center py-2.5 pr-2">
                    <Skeleton className={`h-4 ${width}`} />
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="mt-auto px-gutter pt-2 pb-4 md:mt-0 md:px-gutter-desktop md:pb-10 lg:max-w-readable">
          <Skeleton className="h-control w-full rounded-control" />
        </div>
      </SkeletonRegion>
    </PageContent>
  );
}
