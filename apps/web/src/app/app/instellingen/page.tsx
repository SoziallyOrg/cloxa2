import { Building2, Download, KeyRound, Lock } from "lucide-react";

import { hasLeaverRecords } from "@cloxa/db";
import { t } from "@cloxa/i18n";

import { AccountCard } from "@/components/employee/Account";
import { SettingsSessionRows } from "@/components/employee/SettingsSessionRows";
import { List, Row, Section } from "@/components/ui/List";
import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import { TaskCard } from "@/components/ui/TaskCards";
import { requireEmployeeArea } from "@/lib/auth/context";
import { previewHold } from "@/lib/preview";
import { createClient } from "@/lib/supabase/server";

/** `/app/instellingen`: account, then security, one's own data and sign-out, each with labelled actions. */
export default async function EmployeeSettingsPage() {
  const context = await requireEmployeeArea();
  await previewHold();
  const supabase = await createClient();

  // Whether a PIN is set, never the PIN (the hash column is not even granted).
  const [{ data: pin, error }, leftSomewhere] = await Promise.all([
    supabase
      .from("employee_pins")
      .select("set_at")
      .eq("employee_id", context.employeeId)
      .maybeSingle(),
    // The download also holds employers the person left (ADR 016): say so only then.
    hasLeaverRecords(supabase),
  ]);
  if (error) throw new Error(`employee_pins_unavailable:${error.code}`);

  return (
    <PageContent>
      <NavBar title={t("bottomNav.me")} />
      <List className="gap-8 pb-10 lg:max-w-readable">
        <section className="flex flex-col gap-3">
          <h2 className="text-headline">{t("employeeSettings.sectionAccount")}</h2>
          <AccountCard />
          {context.memberships.length > 1 ? (
            <TaskCard
              href="/kies-organisatie"
              icon={Building2}
              title={t("shell.switchOrganization")}
              description={context.membership.organizationName}
            />
          ) : null}
        </section>
        <Section
          header={t("employeeSettings.sectionSecurity")}
          footer={t("kiosk.pinSettingsIntro")}
        >
          <Row
            href="/app/instellingen/pincode"
            icon={KeyRound}
            title={t("kiosk.menuLink")}
            value={pin ? t("kiosk.pinStateSet") : t("kiosk.pinStateNotSet")}
            action={t("employeeSettings.pinAction")}
            chevron={false}
          />
        </Section>
        <Section
          header={t("employeeSettings.sectionData")}
          footer={
            leftSomewhere
              ? `${t("myData.intro")} ${t("myData.leaversNote")}`
              : t("myData.intro")
          }
        >
          <Row
            href="/mijn-gegevens"
            download
            wrap
            icon={Download}
            title={t("myData.download")}
            subtitle={t("myData.format")}
            action={t("employeeSettings.downloadAction")}
          />
          <Row
            href="/privacy#rollen"
            newTab
            icon={Lock}
            title={t("myData.privacyLink")}
            subtitle={t("myData.privacyHint")}
          />
        </Section>
        <SettingsSessionRows
          employeeId={context.employeeId}
          heading={t("employeeSettings.sectionSessions")}
        />
      </List>
    </PageContent>
  );
}
