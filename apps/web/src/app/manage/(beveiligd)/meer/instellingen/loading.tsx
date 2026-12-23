import { t } from "@cloxa/i18n";

import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import { Skeleton, SkeletonRegion } from "@/components/ui/Skeleton";

/** One setting: its label, the stepper or the switch, and the explanation under it. */
function SkeletonSetting({ stepper = false }: { stepper?: boolean }) {
  return (
    <div className="flex flex-col">
      <div className="border-y border-line">
        <div className="mx-2 flex min-h-row flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2">
          <Skeleton className="h-4 w-40" />
          {stepper ? (
            <span className="flex items-center gap-1">
              <Skeleton className="size-touch-target rounded-full" />
              <span className="block min-h-touch-target w-16 rounded-control border border-field bg-card" />
              <Skeleton className="size-touch-target rounded-full" />
              <span className="block w-32 pl-1">
                <Skeleton className="h-4 w-16" />
              </span>
            </span>
          ) : (
            <Skeleton className="h-8 w-14 rounded-full" />
          )}
        </div>
      </div>
      <Skeleton className="mt-3 ml-1 h-3.5 w-3/4 max-w-sm" />
    </div>
  );
}

/** Instellingen while it loads: retention, offline clocking with its margin, corrections, save. */
export default function SettingsLoading() {
  return (
    <PageContent>
      <NavBar
        title={t("orgSettings.heading")}
        subtitle={t("orgSettings.intro")}
        back={{ href: "/manage/meer", label: t("manageMore.heading") }}
      />
      <SkeletonRegion className="flex flex-col gap-8 px-gutter pb-10 md:px-gutter-desktop">
        <SkeletonSetting stepper />
        <SkeletonSetting />
        <SkeletonSetting stepper />
        <SkeletonSetting stepper />
        <Skeleton className="h-control w-full rounded-control md:max-w-xs" />
      </SkeletonRegion>
    </PageContent>
  );
}
