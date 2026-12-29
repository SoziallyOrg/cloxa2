import Link from "next/link";
import type { Route } from "next";
import { redirect } from "next/navigation";

import { t } from "@cloxa/i18n";
import { currentChoices, MODULES } from "@cloxa/modules";

import { ModuleSwitchCard } from "@/components/modules/ModuleSwitchCard";
import { NavBar } from "@/components/ui/NavBar";
import { CARD_GRID } from "@/components/ui/page-columns";
import { PageContent } from "@/components/ui/PageContent";
import { requireManager } from "@/lib/auth/context";
import { loadOrgModuleRows } from "@/lib/modules/load";
import { previewHold } from "@/lib/preview";
import { createClient } from "@/lib/supabase/server";

import { setModuleEnabledAction } from "./actions";
import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle("modules.heading");

/** Owners and admins: one card per module (switch, one sentence, its page), then CIAO. */
export default async function ManageModulesPage() {
  const context = await requireManager();
  if (context.membership.role !== "owner" && context.membership.role !== "admin") {
    redirect("/manage/meer");
  }
  await previewHold();
  const rows = await loadOrgModuleRows(
    await createClient(),
    context.membership.organizationId,
  );

  return (
    <PageContent>
      <NavBar
        title={t("modules.heading")}
        subtitle={t("modules.intro")}
        back={{ href: "/manage/meer", label: t("manageMore.heading") }}
      />
      <div className="flex flex-col gap-5 px-gutter pb-10 md:px-gutter-desktop">
        <div className={CARD_GRID}>
          {MODULES.map((module) => {
            const row = rows.get(module.id);
            // A module with settings shows its current choice on the link.
            const [choice] = module.configChoices;
            const chosen = choice
              ? choice.options.find(
                  (option) =>
                    option.value === currentChoices(module, row?.config)[choice.key],
                )
              : undefined;
            const label = t(module.label);
            return (
              <ModuleSwitchCard
                key={module.id}
                moduleId={module.id}
                label={label}
                summary={t(module.summary)}
                enabled={row?.enabled ?? false}
                action={setModuleEnabledAction.bind(null, module.id)}
              >
                <Link
                  href={`/manage/meer/modules/${module.id}` as Route}
                  className="focus-ring -ml-1 inline-flex min-h-touch-target items-center rounded-control px-1 text-callout font-semibold text-forest underline-offset-4 hover:underline"
                >
                  {choice && chosen ? (
                    `${t(choice.label)}: ${t(chosen.label)}`
                  ) : (
                    <>
                      {t("modules.detailLink")}
                      {/* Five links that say the same: which module it is, for a screen reader. */}
                      <span className="sr-only">: {label}</span>
                    </>
                  )}
                </Link>
              </ModuleSwitchCard>
            );
          })}
          {/* Not a module: what Cloxa does not do. The paper tone keeps it apart. */}
          <section className="flex flex-col gap-1 rounded-card border border-line p-5">
            <h2 className="text-body font-bold">{t("modules.ciaoTitle")}</h2>
            <p className="text-subhead text-ink-2">{t("modules.ciaoBody")}</p>
          </section>
        </div>
        <p className="text-subhead text-ink-2">{t("modules.listFooter")}</p>
      </div>
    </PageContent>
  );
}
