import { notFound, redirect } from "next/navigation";

import { t } from "@cloxa/i18n";
import { currentChoices, isModuleId, moduleById } from "@cloxa/modules";

import { ModuleConfigChoices } from "@/components/modules/ModuleConfigChoices";
import { ModuleSwitchCard } from "@/components/modules/ModuleSwitchCard";
import { cx } from "@/components/ui/cx";
import { NavBar } from "@/components/ui/NavBar";
import { CARD, TASK_GRID } from "@/components/ui/page-columns";
import { PageContent } from "@/components/ui/PageContent";
import { requireManager } from "@/lib/auth/context";
import { loadOrgModuleRows } from "@/lib/modules/load";
import { previewHold } from "@/lib/preview";
import { createClient } from "@/lib/supabase/server";

import { setModuleConfigAction, setModuleEnabledAction } from "../actions";
import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle("modules.heading");

/** One module: the switch and its settings (if it has any), with what it does beside them. */
export default async function ManageModuleDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const context = await requireManager();
  if (context.membership.role !== "owner" && context.membership.role !== "admin") {
    redirect("/manage/meer");
  }
  const { id } = await params;
  if (!isModuleId(id)) notFound();
  await previewHold();
  const definition = moduleById(id);
  const row = (
    await loadOrgModuleRows(await createClient(), context.membership.organizationId)
  ).get(id);
  const label = t(definition.label);

  return (
    <PageContent>
      <NavBar
        title={label}
        back={{ href: "/manage/meer/modules", label: t("modules.heading") }}
      />
      <div className={cx(TASK_GRID, "gap-3! px-gutter pb-10 md:px-gutter-desktop")}>
        <div className="flex min-w-0 flex-col gap-3">
          <ModuleSwitchCard
            moduleId={definition.id}
            label={label}
            title={t("modules.switchLabel", { module: label })}
            enabled={row?.enabled ?? false}
            action={setModuleEnabledAction.bind(null, definition.id)}
          >
            {definition.configChoices.length === 0 ? (
              <p className="text-subhead text-ink-2">{t("modules.noSettings")}</p>
            ) : null}
          </ModuleSwitchCard>
          {definition.configChoices.length > 0 ? (
            <ModuleConfigChoices
              choices={definition.configChoices}
              initial={currentChoices(definition, row?.config)}
              action={setModuleConfigAction.bind(null, definition.id)}
            />
          ) : null}
        </div>

        <section className={cx(CARD, "flex min-w-0 flex-col gap-1")}>
          <h2 className="text-body font-bold">{t("modules.detailIntro")}</h2>
          <p className="text-body break-words text-ink-2">
            {t(definition.description)}
          </p>
        </section>
      </div>
    </PageContent>
  );
}
