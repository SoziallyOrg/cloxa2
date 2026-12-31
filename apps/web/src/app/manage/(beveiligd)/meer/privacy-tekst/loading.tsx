import { t } from "@cloxa/i18n";

import { NOTICE_ASIDE, NOTICE_TEXT } from "@/components/manage/notice-layout";
import { cx } from "@/components/ui/cx";
import { NavBar } from "@/components/ui/NavBar";
import { CARD, TASK_GRID } from "@/components/ui/page-columns";
import { PageContent } from "@/components/ui/PageContent";
import { Skeleton, SkeletonRegion, SkeletonText } from "@/components/ui/Skeleton";

/** The staff text while it loads: the first sections of the text, and what to know beside it. */
export default function EmployeeNoticeLoading() {
  return (
    <PageContent>
      <NavBar
        title={t("employeeNotice.heading")}
        subtitle={t("employeeNotice.intro")}
        back={{ href: "/manage/meer", label: t("manageMore.heading") }}
      />
      <SkeletonRegion className={cx(TASK_GRID, "px-gutter pb-10 md:px-gutter-desktop")}>
        <div className={NOTICE_ASIDE}>
          <div className={CARD}>
            <p className="text-headline text-attention">
              {t("employeeNotice.conceptTitle")}
            </p>
            <p className="mt-1 text-subhead text-ink-2">
              {t("employeeNotice.conceptNote")}
            </p>
          </div>
          <section>
            <h2 className="text-headline">{t("employeeNotice.featuresHeading")}</h2>
            {/* Whether the text covers working from home depends on the company. */}
            <span className="mt-1 flex h-[42px] flex-col justify-center gap-2">
              <Skeleton className="h-3.5 w-full" />
              <Skeleton className="h-3.5 w-2/3" />
            </span>
            <p className="mt-2 text-subhead text-ink-2">
              {t("employeeNotice.workRegulations")}
            </p>
          </section>
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-3">
              <Skeleton className="h-control w-49 rounded-control" />
              <Skeleton className="h-control w-63 rounded-control" />
            </div>
            {/* The page's status line ("Gekopieerd"), empty at first. */}
            <span />
          </div>
        </div>
        <div className={NOTICE_TEXT}>
          <div className="flex max-w-readable flex-col gap-8">
            <Skeleton className="h-7 w-2/3" />
            <SkeletonText lines={2} />
            {[0, 1, 2].map((section) => (
              <div key={section} className="flex flex-col gap-3">
                <Skeleton className="h-5 w-1/3" />
                <SkeletonText lines={4} />
              </div>
            ))}
          </div>
        </div>
      </SkeletonRegion>
    </PageContent>
  );
}
