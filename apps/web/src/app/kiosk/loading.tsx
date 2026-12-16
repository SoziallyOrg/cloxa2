import { t } from "@cloxa/i18n";

import { KioskShell } from "@/components/kiosk/KioskShell";
import { Skeleton, SkeletonRegion } from "@/components/ui/Skeleton";

/** The tablet while it loads: the brand bar, the heading and a grid of name tiles (12 on a wide tablet). */
export default function KioskLoading() {
  return (
    <KioskShell tagline className="items-center">
      <div className="flex w-full max-w-5xl flex-col gap-6 p-6 md:p-8">
        <h1 className="text-large-title">{t("kiosk.chooseEmployee")}</h1>
        <SkeletonRegion>
          <ul className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
            {Array.from({ length: 12 }, (_, tile) => (
              <li key={tile} className={tile >= 9 ? "hidden lg:block" : undefined}>
                <div className="flex h-full min-h-kiosk-tile w-full flex-col items-center justify-center gap-3 rounded-clock bg-card p-4 shadow-card">
                  <Skeleton className="size-14 shrink-0 rounded-clock" />
                  <Skeleton className="h-5 w-3/5" />
                </div>
              </li>
            ))}
          </ul>
        </SkeletonRegion>
      </div>
    </KioskShell>
  );
}
