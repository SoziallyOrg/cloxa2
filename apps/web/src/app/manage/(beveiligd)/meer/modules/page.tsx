import { redirect } from "next/navigation";

import { t } from "@cloxa/i18n";
import { currentChoices, MODULES } from "@cloxa/modules";

import { ModuleConfigChoices } from "@/components/modules/ModuleConfigChoices";
import { ModuleSwitchCard } from "@/components/modules/ModuleSwitchCard";
import { cx } from "@/components/ui/cx";
import { NavBar } from "@/components/ui/NavBar";
import { CARD_GRID } from "@/components/ui/page-columns";
import { PageContent } from "@/components/ui/PageContent";
import { requireManager } from "@/lib/auth/context";
import { loadOrgModuleRows } from "@/lib/modules/load";
import { previewHold } from "@/lib/preview";
import { createClient } from "@/lib/supabase/server";

import { setModuleConfigAction, setModuleEnabledAction } from "./actions";
import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle("modules.heading");

/** Owners and admins: one card per module (what it does, the switch and its settings), then CIAO. */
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
        <div className={cx(CARD_GRID, "lg:items-start")}>
          {MODULES.map((module) => {
            const row = rows.get(module.id);
            return (
              <ModuleSwitchCard
                key={module.id}
                moduleId={module.id}
                label={t(module.label)}
                description={t(module.description)}
                enabled={row?.enabled ?? false}
                action={setModuleEnabledAction.bind(null, module.id)}
              >
                {module.configChoices.length > 0 ? (
                  <ModuleConfigChoices
                    choices={module.configChoices}
                    initial={currentChoices(module, row?.config)}
                    action={setModuleConfigAction.bind(null, module.id)}
                  />
                ) : null}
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
