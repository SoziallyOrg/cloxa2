import { t } from "@cloxa/i18n";

import { GROUP_LABEL, WHITE_ROW } from "@/components/employee/home-layout";
import { cx } from "@/components/ui/cx";
import { PageContent } from "@/components/ui/PageContent";
import { Skeleton, SkeletonRegion } from "@/components/ui/Skeleton";

/** A fact row of "Vandaag", "Deze week" and "Laatste registraties". */
function FactRows({ rows }: { rows: number }) {
  return (
    <ul className="flex flex-col gap-2">
      {Array.from({ length: rows }, (_, row) => (
        <li key={row} className={WHITE_ROW}>
          <Skeleton className={cx("h-4", row % 2 === 0 ? "w-32" : "w-40")} />
          <Skeleton className="h-4 w-14" />
        </li>
      ))}
    </ul>
  );
}

/**
 * Klok while it loads: the hero card with the ring's box, the 76px action
 * boxes and the fact rows. Never a clock button: the state is not known yet.
 */
export default function KlokLoading() {
  return (
    <PageContent className="flex flex-1 flex-col">
      <div className="flex flex-1 flex-col">
        <SkeletonRegion
          fill
          className="lg:grid lg:grid-cols-[360px_minmax(0,1fr)] lg:content-start lg:items-start lg:gap-8 lg:p-8 xl:grid-cols-[420px_minmax(0,1fr)]"
        >
          <div className="flex flex-col gap-4">
            <div className="flex flex-col rounded-b-hero bg-card pt-[calc(env(safe-area-inset-top)+5.5rem)] pb-6 shadow-card md:pt-8 lg:rounded-clock">
              <span className="mx-auto mt-5 block size-[300px] rounded-full bg-line p-[22px]">
                <span className="block size-full rounded-full bg-card" />
              </span>
              <div className="mt-6 flex flex-col gap-3 px-5">
                <Skeleton className="h-primary-action w-full rounded-clock" />
                <Skeleton className="h-control w-full rounded-control" />
              </div>
            </div>
          </div>
          <div className="flex flex-col gap-7 px-gutter pt-6 pb-8 lg:p-0">
            <section>
              <h2 className={GROUP_LABEL}>{t("clock.todayHeading")}</h2>
              <FactRows rows={3} />
            </section>
            <section className="hidden lg:block">
              <h2 className={GROUP_LABEL}>{t("clock.weekHeading")}</h2>
              <FactRows rows={2} />
            </section>
            <section className="hidden lg:block">
              <h2 className={GROUP_LABEL}>{t("clock.latestHeading")}</h2>
              <FactRows rows={4} />
            </section>
          </div>
        </SkeletonRegion>
      </div>
    </PageContent>
  );
}
