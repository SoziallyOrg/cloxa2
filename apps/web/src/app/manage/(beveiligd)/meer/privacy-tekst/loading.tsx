import { t } from "@cloxa/i18n";

import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import { Skeleton, SkeletonRegion, SkeletonText } from "@/components/ui/Skeleton";

/** The staff text while it loads: the notice, the actions and the first sections of the document. */
export default function EmployeeNoticeLoading() {
  return (
    <PageContent>
      <NavBar
        title={t("employeeNotice.heading")}
        subtitle={t("employeeNotice.intro")}
        back={{ href: "/manage/meer", label: t("manageMore.heading") }}
      />
      <SkeletonRegion className="flex flex-col gap-7 px-gutter pb-10 md:px-gutter-desktop lg:max-w-readable">
        <div className="rounded-group bg-surface p-5">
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
          <span className="mt-1 flex h-[21px] items-center">
            <Skeleton className="h-4 w-64" />
          </span>
          <p className="mt-2 text-subhead text-ink-2">
            {t("employeeNotice.workRegulations")}
          </p>
        </section>
        <div className="flex flex-wrap gap-3">
          <Skeleton className="h-control w-40 rounded-control" />
          <Skeleton className="h-control w-40 rounded-control" />
        </div>
        <div className="flex flex-col gap-8 rounded-group bg-card p-5 md:p-8">
          <Skeleton className="h-7 w-2/3" />
          <SkeletonText lines={2} />
          {[0, 1].map((section) => (
            <div key={section} className="flex flex-col gap-3">
              <Skeleton className="h-5 w-1/3" />
              <SkeletonText lines={4} />
            </div>
          ))}
        </div>
      </SkeletonRegion>
    </PageContent>
  );
}
