import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { employeeNoticeDocument, t, type LegalDocument } from "@cloxa/i18n";

import { EmployeeNoticeActions } from "@/components/manage/EmployeeNoticeActions";
import { NOTICE_ASIDE, NOTICE_TEXT } from "@/components/manage/notice-layout";
import { Block } from "@/components/site/LegalPage";
import { cx } from "@/components/ui/cx";
import { NavBar } from "@/components/ui/NavBar";
import { CARD, TASK_GRID } from "@/components/ui/page-columns";
import { PageContent } from "@/components/ui/PageContent";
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

/**
 * Owners and admins: a concept text for staff and the work regulations, following the
 * org's modules. On a wide screen the text stands left, and what to know and do about it
 * stays in view beside it.
 */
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
    student: modules.some(({ module }) => module.id === "student"),
    interim: modules.some(({ module }) => module.id === "interim"),
  });

  return (
    <PageContent>
      <NavBar
        title={t("employeeNotice.heading")}
        subtitle={t("employeeNotice.intro")}
        back={{ href: "/manage/meer", label: t("manageMore.heading") }}
      />
      <div className={cx(TASK_GRID, "px-gutter pb-10 md:px-gutter-desktop")}>
        <aside className={NOTICE_ASIDE}>
          <div role="note" className={CARD}>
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
        </aside>
        <article className={NOTICE_TEXT}>
          <div className="max-w-readable space-y-8">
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
          </div>
        </article>
      </div>
    </PageContent>
  );
}
