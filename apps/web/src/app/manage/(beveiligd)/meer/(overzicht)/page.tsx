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
import { NavBar } from "@/components/ui/NavBar";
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
      <div className="flex flex-col gap-8 px-gutter pb-10 md:px-gutter-desktop">
        <TaskSection wide heading={t("manageMore.sectionManage")}>
          {/* From 768px these two are in the sidebar beside this page. */}
          <TaskCard
            href="/manage/meer/exports"
            icon={FileDown}
            title={t("exports.moreLink")}
            description={t("manageMore.exportsHint")}
            phoneOnly
          />
          {isOrgAdmin ? (
            <>
              <TaskCard
                href="/manage/meer/kiosks"
                icon={Tablet}
                title={t("manageKiosks.moreLink")}
                description={t("manageMore.kiosksHint")}
                phoneOnly
              />
              <TaskCard
                href="/manage/meer/locaties"
                icon={MapPin}
                title={t("manageSites.moreLink")}
                description={t("manageMore.sitesHint")}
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
              <TaskCard
                href="/manage/meer/audit"
                icon={ScrollText}
                title={t("audit.moreLink")}
                description={t("manageMore.auditHint")}
              />
            </>
          ) : null}
        </TaskSection>
        <TaskSection wide heading={t("manageMore.sectionDocuments")}>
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
          <TaskSection wide heading={t("manageMore.sectionAccount")}>
            <TaskCard
              href="/kies-organisatie"
              icon={Building2}
              title={t("shell.switchOrganization")}
              description={context.membership.organizationName}
            />
          </TaskSection>
        ) : null}
        {/* From 768px signing out is in the account menu, at the bottom of the sidebar. */}
        <div className="md:hidden">
          <ManageSessionRows heading={t("manageMore.sectionSignOut")} />
        </div>
      </div>
    </PageContent>
  );
}
