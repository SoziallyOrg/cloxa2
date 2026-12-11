import { Building2, Download, KeyRound, Lock } from "lucide-react";

import { hasLeaverRecords } from "@cloxa/db";
import { t } from "@cloxa/i18n";

import { AccountCard } from "@/components/employee/Account";
import { SettingsSessionRows } from "@/components/employee/SettingsSessionRows";
import { List, Row, Section } from "@/components/ui/List";
import { NavBar } from "@/components/ui/NavBar";
import { PageTransition } from "@/components/ui/PageTransition";
import { requireEmployeeArea } from "@/lib/auth/context";
import { previewHold } from "@/lib/preview";
import { createClient } from "@/lib/supabase/server";

/** `/app/instellingen`: the kiosk PIN, a download of all one's own data, sign-out. */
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
    <PageTransition>
      <NavBar title={t("kiosk.settingsTitle")} />
      <List className="pb-10 lg:max-w-readable">
        <AccountCard />
        {context.memberships.length > 1 ? (
          <Section>
            <Row
              href="/kies-organisatie"
              icon={Building2}
              title={t("shell.switchOrganization")}
              subtitle={context.membership.organizationName}
            />
          </Section>
        ) : null}
        <Section footer={t("kiosk.pinSettingsIntro")}>
          <Row
            href="/app/instellingen/pincode"
            icon={KeyRound}
            title={t("kiosk.menuLink")}
            value={pin ? t("kiosk.pinStateSet") : t("kiosk.pinStateNotSet")}
          />
        </Section>
        <Section
          footer={
            leftSomewhere
              ? `${t("myData.intro")} ${t("myData.leaversNote")}`
              : t("myData.intro")
          }
        >
          <Row
            href="/mijn-gegevens"
            download
            icon={Download}
            title={t("myData.download")}
            subtitle={t("myData.format")}
          />
        </Section>
        <Section>
          <Row
            href="/privacy#rollen"
            icon={Lock}
            title={t("myData.privacyLink")}
            subtitle={t("myData.privacyHint")}
          />
        </Section>
        <SettingsSessionRows employeeId={context.employeeId} />
      </List>
    </PageTransition>
  );
}
