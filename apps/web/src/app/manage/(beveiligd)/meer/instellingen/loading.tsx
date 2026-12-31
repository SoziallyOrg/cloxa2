import { t, type CatalogKey } from "@cloxa/i18n";

import { cx } from "@/components/ui/cx";
import { NavBar } from "@/components/ui/NavBar";
import { CARD, CARD_GRID } from "@/components/ui/page-columns";
import { PageContent } from "@/components/ui/PageContent";
import { Skeleton, SkeletonRegion } from "@/components/ui/Skeleton";

/** A number: its label, the explanation, and the box between minus and plus. */
function SkeletonNumber({
  label,
  hint,
  unit,
}: {
  label: CatalogKey;
  hint: CatalogKey;
  unit: CatalogKey;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <p className="text-body font-bold">{t(label)}</p>
        <p className="text-subhead text-ink-2">{t(hint)}</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex h-[50px] w-[162px] items-center justify-center rounded-control border border-field bg-card">
          <Skeleton className="h-4 w-8" />
        </span>
        <span className="text-body text-ink-2">{t(unit)}</span>
      </div>
    </div>
  );
}

/** Instellingen while it loads: the same three cards with their real texts. */
export default function SettingsLoading() {
  return (
    <PageContent>
      <NavBar
        title={t("orgSettings.heading")}
        subtitle={t("orgSettings.intro")}
        back={{ href: "/manage/meer", label: t("manageMore.heading") }}
      />
      <SkeletonRegion className="flex flex-col gap-6 px-gutter pb-10 md:px-gutter-desktop">
        <div className={CARD_GRID}>
          <div className={CARD}>
            <SkeletonNumber
              label="orgSettings.retentionShort"
              hint="orgSettings.retentionHint"
              unit="orgSettings.retentionUnit"
            />
          </div>
          <div className={cx(CARD, "flex flex-col gap-4 lg:row-span-2 2xl:row-span-1")}>
            <div className="flex items-start justify-between gap-4">
              <div className="flex min-w-0 flex-col gap-1">
                <p className="text-body font-bold">{t("orgSettings.offlineShort")}</p>
                <p className="text-subhead text-ink-2">
                  {t("orgSettings.offlineHint")}
                </p>
              </div>
              <Skeleton className="h-8 w-[72px] shrink-0 rounded-[12px]" />
            </div>
            <div className="border-t border-line pt-4">
              <SkeletonNumber
                label="orgSettings.skewShort"
                hint="orgSettings.skewHint"
                unit="orgSettings.skewUnit"
              />
            </div>
          </div>
          <div className={CARD}>
            <SkeletonNumber
              label="orgSettings.correctionShort"
              hint="orgSettings.correctionHint"
              unit="orgSettings.correctionUnit"
            />
          </div>
        </div>
        <Skeleton className="h-control w-full rounded-control md:max-w-xs" />
      </SkeletonRegion>
    </PageContent>
  );
}
