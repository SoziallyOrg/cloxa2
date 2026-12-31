import { Building2, Download, KeyRound, Lock } from "lucide-react";

import { hasLeaverRecords } from "@cloxa/db";
import { t } from "@cloxa/i18n";

import { AccountCard } from "@/components/employee/Account";
import { SettingsSessionRows } from "@/components/employee/SettingsSessionRows";
import { cx } from "@/components/ui/cx";
import { NavBar } from "@/components/ui/NavBar";
import { SECTION_PAIRS } from "@/components/ui/page-columns";
import { PageContent } from "@/components/ui/PageContent";
import { TaskCard, TaskSection } from "@/components/ui/TaskCards";
import { requireEmployeeArea } from "@/lib/auth/context";
import { previewHold } from "@/lib/preview";
import { createClient } from "@/lib/supabase/server";
import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle("bottomNav.me");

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
      <div className={cx(SECTION_PAIRS, "px-gutter pb-10 md:px-gutter-desktop")}>
        <TaskSection heading={t("employeeSettings.sectionAccount")}>
          <AccountCard />
          {context.memberships.length > 1 ? (
            <TaskCard
              href="/kies-organisatie"
              icon={Building2}
              title={t("shell.switchOrganization")}
              description={context.membership.organizationName}
            />
          ) : null}
        </TaskSection>
        <TaskSection heading={t("employeeSettings.sectionSecurity")}>
          <TaskCard
            href="/app/instellingen/pincode"
            icon={KeyRound}
            title={t("kiosk.menuLink")}
            description={`${pin ? t("kiosk.pinStateSet") : t("kiosk.pinStateNotSet")}. ${t("kiosk.pinSettingsIntro")}`}
            action={t("employeeSettings.pinAction")}
          />
        </TaskSection>
        <TaskSection
          heading={t("employeeSettings.sectionData")}
          footer={
            leftSomewhere
              ? `${t("myData.intro")} ${t("myData.leaversNote")}`
              : t("myData.intro")
          }
        >
          <TaskCard
            href="/mijn-gegevens"
            download
            icon={Download}
            title={t("myData.download")}
            description={t("myData.format")}
            action={t("employeeSettings.downloadAction")}
          />
          <TaskCard
            href="/privacy#rollen"
            newTab
            icon={Lock}
            title={t("myData.privacyLink")}
            description={t("myData.privacyHint")}
          />
        </TaskSection>
        <SettingsSessionRows
          employeeId={context.employeeId}
          heading={t("employeeSettings.sectionSessions")}
        />
      </div>
    </PageContent>
  );
}
