import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { employeeNoticeDocument, t, type LegalDocument } from "@cloxa/i18n";

import { EmployeeNoticeActions } from "@/components/manage/EmployeeNoticeActions";
import { Block } from "@/components/site/LegalPage";
import { List } from "@/components/ui/List";
import { NavBar } from "@/components/ui/NavBar";
import { PageTransition } from "@/components/ui/PageTransition";
import { requireManager } from "@/lib/auth/context";
import { loadEnabledModules } from "@/lib/modules/load";
import { previewHold } from "@/lib/preview";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: t("employeeNotice.metaTitle") };

/** The notice as plain text, for "copy". Tables and forms don't occur in it. */
function toPlainText(document: LegalDocument): string {
  const parts = [document.title, "", document.intro];
  for (const section of document.sections) {
    parts.push("", section.heading);
    for (const block of section.blocks) {
      if (block.kind === "p") parts.push(block.text);
      else if (block.kind === "list") parts.push(...block.items.map((i) => `- ${i}`));
    }
  }
  return parts.join("\n");
}

/** Owners and admins: a concept text for staff and the work regulations, following the org's modules. */
export default async function EmployeeNoticePage() {
  const context = await requireManager();
  if (context.membership.role !== "owner" && context.membership.role !== "admin") {
    redirect("/manage/meer");
  }
  await previewHold();
  const modules = await loadEnabledModules(
    await createClient(),
    context.membership.organizationId,
  );
  const telework = modules.some(({ module }) => module.id === "telework");
  const document = employeeNoticeDocument({
    employer: context.membership.organizationName,
    telework,
  });

  return (
    <PageTransition>
      <NavBar
        title={t("employeeNotice.heading")}
        subtitle={t("employeeNotice.intro")}
        back={{ href: "/manage/meer", label: t("manageMore.heading") }}
      />
      <List className="pb-10 lg:max-w-readable">
        <div role="note" className="rounded-group bg-surface p-5">
          <p className="text-headline text-attention">
            {t("employeeNotice.conceptTitle")}
          </p>
          <p className="mt-1 text-subhead text-ink-2">
            {t("employeeNotice.conceptNote")}
          </p>
        </div>
        <section className="print:hidden">
          <h2 className="text-headline">{t("employeeNotice.featuresHeading")}</h2>
          <p className="mt-1 text-subhead text-ink-2">
            {telework
              ? t("employeeNotice.featureTelework")
              : t("employeeNotice.featureNoTelework")}
          </p>
          <p className="mt-2 text-subhead text-ink-2">
            {t("employeeNotice.workRegulations")}
          </p>
        </section>
        <EmployeeNoticeActions text={toPlainText(document)} />
        <article className="space-y-8 rounded-group bg-card p-5 md:p-8 print:p-0">
          <h2 className="text-title-2 font-semibold">{document.title}</h2>
          <p className="text-body text-ink-2">{document.intro}</p>
          {document.sections.map((section) => (
            <section key={section.id}>
              <h3 className="text-headline">{section.heading}</h3>
              <div className="mt-3 space-y-3 text-body leading-relaxed">
                {section.blocks.map((block, index) => (
                  <Block key={index} block={block} />
                ))}
              </div>
            </section>
          ))}
        </article>
      </List>
    </PageTransition>
  );
}
