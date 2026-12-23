import { t } from "@cloxa/i18n";

import { PIN_EXPLANATION, PIN_FIELDS } from "@/components/kiosk/pin-layout";
import { cx } from "@/components/ui/cx";
import { NavBar } from "@/components/ui/NavBar";
import { TASK_GRID } from "@/components/ui/page-columns";
import { PageContent } from "@/components/ui/PageContent";
import { Skeleton, SkeletonRegion } from "@/components/ui/Skeleton";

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
        className={cx(TASK_GRID, "px-gutter md:px-gutter-desktop xl:flex-none")}
      >
        <div className={PIN_EXPLANATION}>
          <p>{t("kiosk.pinSettingsIntro")}</p>
          <p>{t("kiosk.pinAllEmployers")}</p>
        </div>
        <div className="flex flex-1 flex-col gap-6 pb-6">
          <div className={PIN_FIELDS}>
            {[0, 1].map((field) => (
              <div key={field} className="flex flex-col gap-2">
                <span className="flex h-[25px] items-center">
                  <Skeleton className="h-4 w-32" />
                </span>
                <span className="block min-h-row w-full rounded-control border border-field bg-card" />
                {field === 0 ? (
                  <p className="text-subhead text-ink-2">
                    {t("kiosk.pinSettingsHint")}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
          <Skeleton className="mt-auto h-control w-full rounded-control md:mt-0 md:max-w-xs" />
        </div>
      </SkeletonRegion>
    </PageContent>
  );
}
