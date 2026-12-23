import { t } from "@cloxa/i18n";

import { KioskShell } from "@/components/kiosk/KioskShell";
import { Heading } from "@/components/ui/Heading";
import { Skeleton, SkeletonRegion } from "@/components/ui/Skeleton";

/** Pairing while it loads: the same card and words; only the field and button wait. */
export default function KioskPairLoading() {
  return (
    <KioskShell className="items-center justify-center p-6">
      <div className="flex w-full max-w-lg flex-col gap-6 rounded-hero bg-card p-8 shadow-card">
        <Heading level={1}>{t("kiosk.pairTitle")}</Heading>
        <p className="text-body">{t("kiosk.pairIntro")}</p>
        <SkeletonRegion className="flex flex-col gap-8">
          <div className="flex flex-col gap-2">
            <p className="text-body font-semibold">{t("kiosk.pairLabel")}</p>
            <span className="block min-h-primary-action rounded-clock border-[1.5px] border-field" />
            <p className="text-subhead text-ink-2">{t("kiosk.pairHint")}</p>
          </div>
          <Skeleton className="h-[76px] w-full rounded-clock" />
        </SkeletonRegion>
      </div>
    </KioskShell>
  );
}
