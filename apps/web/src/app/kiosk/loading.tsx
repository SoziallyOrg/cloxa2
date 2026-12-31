import { t } from "@cloxa/i18n";

import { KioskShell } from "@/components/kiosk/KioskShell";
import { Skeleton, SkeletonRegion } from "@/components/ui/Skeleton";

/** The tablet while it loads: the brand bar, the heading and a grid of name tiles (12 on a wide tablet). */
export default function KioskLoading() {
  return (
    <KioskShell>
      <div className="flex w-full flex-col gap-5 px-6 pt-6 pb-4 md:px-10">
        <h1 className="text-title-1 font-extrabold">{t("kiosk.chooseEmployee")}</h1>
        <SkeletonRegion>
          <ul className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
            {Array.from({ length: 12 }, (_, tile) => (
              <li key={tile} className={tile >= 9 ? "hidden lg:block" : undefined}>
                <div className="flex h-full min-h-kiosk-tile w-full flex-col justify-between gap-3 rounded-clock bg-card p-5 shadow-card">
                  <Skeleton className="h-6 w-3/5" />
                  <Skeleton className="h-5 w-2/5" />
                </div>
              </li>
            ))}
          </ul>
        </SkeletonRegion>
      </div>
    </KioskShell>
  );
}
