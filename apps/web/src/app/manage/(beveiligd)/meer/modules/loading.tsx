import { t } from "@cloxa/i18n";
import { MODULES } from "@cloxa/modules";

import { cx } from "@/components/ui/cx";
import { NavBar } from "@/components/ui/NavBar";
import { CARD, CARD_GRID } from "@/components/ui/page-columns";
import { PageContent } from "@/components/ui/PageContent";
import { Skeleton, SkeletonRegion } from "@/components/ui/Skeleton";

/** Modules while it loads: the cards with their real names, only the switch and choice wait. */
export default function ModulesLoading() {
  return (
    <PageContent>
      <NavBar
        title={t("modules.heading")}
        subtitle={t("modules.intro")}
        back={{ href: "/manage/meer", label: t("manageMore.heading") }}
      />
      <SkeletonRegion className="flex flex-col gap-5 px-gutter pb-10 md:px-gutter-desktop">
        <div className={cx(CARD_GRID, "lg:items-start")}>
          {MODULES.map((module) => (
            <div key={module.id} className={cx(CARD, "flex min-w-0 flex-col gap-3")}>
              <div className="flex items-start justify-between gap-4">
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="text-body font-bold break-words">{t(module.label)}</p>
                  <p className="text-subhead break-words text-ink-2">
                    {t(module.description)}
                  </p>
                </div>
                <Skeleton className="h-8 w-[72px] shrink-0 rounded-[12px]" />
              </div>
              {module.configChoices.length > 0 ? (
                <Skeleton className="h-28 w-full rounded-control" />
              ) : null}
            </div>
          ))}
          <section className="flex flex-col gap-1 rounded-card border border-line p-5">
            <p className="text-body font-bold">{t("modules.ciaoTitle")}</p>
            <p className="text-subhead text-ink-2">{t("modules.ciaoBody")}</p>
          </section>
        </div>
        <p className="text-subhead text-ink-2">{t("modules.listFooter")}</p>
      </SkeletonRegion>
    </PageContent>
  );
}
