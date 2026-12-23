import { t } from "@cloxa/i18n";

import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import { Skeleton, SkeletonForm, SkeletonRegion } from "@/components/ui/Skeleton";

/** Kiosk-pincode while it loads: the back link, the explanation, the card with two fields and the button. */
export default function PinLoading() {
  return (
    <PageContent className="flex flex-1 flex-col">
      <NavBar
        title={t("kiosk.pinSettingsHeading")}
        back={{ href: "/app/instellingen", label: t("bottomNav.me") }}
      />
      <SkeletonRegion
        fill
        className="gap-7 px-gutter md:px-gutter-desktop lg:max-w-readable"
      >
        <div className="flex flex-col gap-2 rounded-card bg-fill p-4 text-subhead text-ink-2">
          <p>{t("kiosk.pinSettingsIntro")}</p>
          <p>{t("kiosk.pinAllEmployers")}</p>
        </div>
        <div className="flex flex-1 flex-col gap-6 pb-6">
          <div className="rounded-card bg-card p-5 shadow-card">
            <SkeletonForm fields={2} submit={false} />
          </div>
          <Skeleton className="mt-auto h-control w-full rounded-control md:mt-0" />
        </div>
      </SkeletonRegion>
    </PageContent>
  );
}
