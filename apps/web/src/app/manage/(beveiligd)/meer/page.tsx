import {
  Building2,
  Clock,
  FileDown,
  FileText,
  Lock,
  MapPin,
  Puzzle,
  ScrollText,
  Settings,
  ShieldCheck,
  Tablet,
} from "lucide-react";

import { t } from "@cloxa/i18n";

import { ManageSessionRows } from "@/components/manage/ManageAccount";
import { List, Row, Section } from "@/components/ui/List";
import { NavBar } from "@/components/ui/NavBar";
import { PageTransition } from "@/components/ui/PageTransition";
import { requireManager } from "@/lib/auth/context";
import { previewHold } from "@/lib/preview";

export default async function ManageMeerPage() {
  const context = await requireManager();
  await previewHold();
  const isOrgAdmin =
    context.membership.role === "owner" || context.membership.role === "admin";

  return (
    <PageTransition>
      <NavBar title={t("manageMore.heading")} />
      <List className="pb-10">
        <Section>
          <Row
            href="/manage/meer/exports"
            icon={FileDown}
            title={t("exports.moreLink")}
          />
          {isOrgAdmin ? (
            <>
              <Row
                href="/manage/meer/instellingen"
                icon={Settings}
                title={t("manageMore.settings")}
              />
              <Row
                href="/manage/meer/locaties"
                icon={MapPin}
                title={t("manageSites.moreLink")}
              />
              <Row
                href="/manage/meer/kiosks"
                icon={Tablet}
                title={t("manageKiosks.moreLink")}
              />
              <Row
                href="/manage/meer/modules"
                icon={Puzzle}
                title={t("modules.moreLink")}
              />
              <Row
                href="/manage/meer/privacy-tekst"
                icon={FileText}
                title={t("employeeNotice.moreLink")}
                subtitle={t("employeeNotice.moreHint")}
              />
              <Row
                href="/manage/meer/audit"
                icon={ScrollText}
                title={t("audit.moreLink")}
              />
            </>
          ) : null}
        </Section>
        <Section>
          <Row
            href="/manage/beveiliging/instellen"
            icon={ShieldCheck}
            title={t("manageMore.security")}
          />
          <Row
            href="/privacy#rollen"
            icon={Lock}
            title={t("manageMore.privacy")}
            subtitle={t("manageMore.privacyHint")}
          />
          {context.employeeId !== null ? (
            <Row href="/app" icon={Clock} title={t("manageNav.switchToEmployee")} />
          ) : null}
          {context.memberships.length > 1 ? (
            <Row
              href="/kies-organisatie"
              icon={Building2}
              title={t("shell.switchOrganization")}
              subtitle={context.membership.organizationName}
            />
          ) : null}
        </Section>
        <ManageSessionRows />
      </List>
    </PageTransition>
  );
}
