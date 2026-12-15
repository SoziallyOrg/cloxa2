import { t } from "@cloxa/i18n";

import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import { SkeletonForm, SkeletonRegion, SkeletonText } from "@/components/ui/Skeleton";

/** Kiosk-pincode while it loads: the back link, the intro box and the two fields. */
export default function PinLoading() {
  return (
    <PageContent className="flex flex-1 flex-col">
      <NavBar
        title={t("kiosk.pinSettingsHeading")}
        back={{ href: "/app/instellingen", label: t("kiosk.settingsTitle") }}
      />
      <SkeletonRegion
        fill
        className="gap-7 px-gutter pb-10 md:px-gutter-desktop lg:max-w-readable"
      >
        <div className="rounded-card bg-fill p-4">
          <SkeletonText lines={2} />
        </div>
        <SkeletonForm fields={2} />
      </SkeletonRegion>
    </PageContent>
  );
}
