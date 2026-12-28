import {
  Building2,
  FileDown,
  FileText,
  Lock,
  MapPin,
  Puzzle,
  ScrollText,
  Settings,
  Tablet,
} from "lucide-react";

import { t } from "@cloxa/i18n";

import { ManageSessionRows } from "@/components/manage/ManageAccount";
import { cx } from "@/components/ui/cx";
import { NavBar } from "@/components/ui/NavBar";
import { SECTION_COLUMNS } from "@/components/ui/page-columns";
import { PageContent } from "@/components/ui/PageContent";
import { TaskCard, TaskSection } from "@/components/ui/TaskCards";
import { requireManager } from "@/lib/auth/context";
import { previewHold } from "@/lib/preview";
import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle("manageMore.heading");

/** Meer: a directory of tasks in named sections, not a settings list. */
export default async function ManageMeerPage() {
  const context = await requireManager();
  await previewHold();
  const isOrgAdmin =
    context.membership.role === "owner" || context.membership.role === "admin";

  return (
    <PageContent>
      <NavBar title={t("manageMore.heading")} />
      <div className={cx(SECTION_COLUMNS, "px-gutter pb-10 md:px-gutter-desktop")}>
        <TaskSection heading={t("manageMore.sectionHours")}>
          <TaskCard
            href="/manage/meer/exports"
            icon={FileDown}
            title={t("exports.moreLink")}
            description={t("manageMore.exportsHint")}
          />
          {isOrgAdmin ? (
            <TaskCard
              href="/manage/meer/audit"
              icon={ScrollText}
              title={t("audit.moreLink")}
              description={t("manageMore.auditHint")}
            />
          ) : null}
        </TaskSection>
        {isOrgAdmin ? (
          <TaskSection heading={t("manageMore.sectionOrganisation")}>
            <TaskCard
              href="/manage/meer/locaties"
              icon={MapPin}
              title={t("manageSites.moreLink")}
              description={t("manageMore.sitesHint")}
            />
            <TaskCard
              href="/manage/meer/kiosks"
              icon={Tablet}
              title={t("manageKiosks.moreLink")}
              description={t("manageMore.kiosksHint")}
            />
            <TaskCard
              href="/manage/meer/instellingen"
              icon={Settings}
              title={t("manageMore.settings")}
              description={t("manageMore.settingsHint")}
            />
            <TaskCard
              href="/manage/meer/modules"
              icon={Puzzle}
              title={t("modules.moreLink")}
              description={t("manageMore.modulesHint")}
            />
          </TaskSection>
        ) : null}
        <TaskSection heading={t("manageMore.sectionDocuments")}>
          {isOrgAdmin ? (
            <TaskCard
              href="/manage/meer/privacy-tekst"
              icon={FileText}
              title={t("employeeNotice.moreLink")}
              description={t("employeeNotice.moreHint")}
            />
          ) : null}
          <TaskCard
            href="/privacy#rollen"
            icon={Lock}
            title={t("manageMore.privacy")}
            description={t("manageMore.privacyHint")}
            newTab
          />
        </TaskSection>
        {context.memberships.length > 1 ? (
          <TaskSection heading={t("manageMore.sectionAccount")}>
            <TaskCard
              href="/kies-organisatie"
              icon={Building2}
              title={t("shell.switchOrganization")}
              description={context.membership.organizationName}
            />
          </TaskSection>
        ) : null}
        <ManageSessionRows heading={t("manageMore.sectionSignOut")} />
      </div>
    </PageContent>
  );
}
