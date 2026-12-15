import { t } from "@cloxa/i18n";

import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import { Skeleton, SkeletonList, SkeletonRegion } from "@/components/ui/Skeleton";

/** The correction wizard while it loads: the steps, three choices and the action space. */
export default function NewQuestionLoading() {
  return (
    <PageContent className="flex flex-1 flex-col">
      <NavBar
        title={t("correctionForm.step1Title")}
        back={{ href: "/app/vragen", label: t("questions.heading") }}
      />
      <SkeletonRegion fill className="px-gutter md:px-gutter-desktop lg:max-w-readable">
        <div className="flex flex-col gap-7 pb-6">
          <span className="flex gap-1.5 px-1">
            {[0, 1, 2].map((bar) => (
              <Skeleton key={bar} className="h-2 w-10 rounded-full" />
            ))}
          </span>
          <SkeletonList rows={3} />
        </div>
        <div className="mt-auto pt-2 pb-4 md:pb-10">
          <Skeleton className="h-control w-full rounded-control" />
        </div>
      </SkeletonRegion>
    </PageContent>
  );
}
