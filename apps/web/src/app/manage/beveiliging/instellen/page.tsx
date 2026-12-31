import { redirect } from "next/navigation";

import { t } from "@cloxa/i18n";

import { AuthShell } from "@/components/auth/AuthShell";
import { MfaEnrolment } from "@/components/auth/MfaEnrolment";
import { MfaHelp } from "@/components/auth/MfaHelp";
import { SessionActions } from "@/components/auth/SessionActions";
import { hasVerifiedTotp, requirePrivilegedRole } from "@/lib/auth/context";
import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle("mfa.setupTitle");

export default async function MfaSetupPage() {
  const context = await requirePrivilegedRole();
  // One factor per manager for now; replacing it needs recovery (TODO).
  if (await hasVerifiedTotp()) redirect("/manage/beveiliging/controle");

  return (
    <AuthShell
      title={t("mfa.setupTitle")}
      intro={
        <>
          <p className="text-body text-ink-2">{t("mfa.setupIntro")}</p>
          <p className="text-body font-semibold">{t("mfa.setupInstall")}</p>
        </>
      }
    >
      <MfaEnrolment />
      <MfaHelp role={context.membership.role} />
      <SessionActions />
    </AuthShell>
  );
}
