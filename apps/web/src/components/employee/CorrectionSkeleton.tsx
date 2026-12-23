import { t, type CatalogKey } from "@cloxa/i18n";

import { cx } from "../ui/cx";
import { CARD } from "../ui/page-columns";
import { PageContent } from "../ui/PageContent";
import { Skeleton, SkeletonRegion, SkeletonTitle } from "../ui/Skeleton";
import { WIZARD_ACTION, WIZARD_GRID, WIZARD_SUMMARY } from "./correction-layout";

const FACTS: readonly CatalogKey[] = [
  "correctionForm.summaryKind",
  "correctionForm.summaryDay",
  "correctionForm.summaryMoment",
  "correctionForm.summaryReason",
];

/**
 * The correction wizard's first screen while it loads. The back link and the
 * title are placeholders: they depend on where it was opened from and for whom.
 */
export function CorrectionSkeleton({ manager = false }: { manager?: boolean }) {
  return (
    <PageContent className="flex flex-1 flex-col">
      <SkeletonRegion fill>
        <SkeletonTitle back />
        <div className={WIZARD_GRID}>
          <div className="flex flex-col gap-7 px-gutter pb-6 md:px-gutter-desktop">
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
              {manager ? <Skeleton className="mb-3 ml-1 h-3.5 w-24" /> : null}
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
          {/* The answers so far: only beside the questions, so not on a phone. */}
          <div className={cx(WIZARD_SUMMARY, "hidden xl:block")}>
            <div className={cx(CARD, "flex flex-col gap-3")}>
              <p className="text-headline">
                {t(
                  manager
                    ? "manageCorrection.reviewSoFar"
                    : "correctionForm.summarySoFar",
                )}
              </p>
              <div className="flex flex-col [&>div~div]:border-t [&>div~div]:border-line">
                {FACTS.map((fact) => (
                  <div
                    key={fact}
                    className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-x-3 py-2.5"
                  >
                    <span className="text-subhead leading-6 text-ink-2">{t(fact)}</span>
                    <Skeleton className="h-3.5 w-2/3" />
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className={WIZARD_ACTION}>
            <Skeleton className="h-control w-full rounded-control md:max-w-xs" />
          </div>
        </div>
      </SkeletonRegion>
    </PageContent>
  );
}
