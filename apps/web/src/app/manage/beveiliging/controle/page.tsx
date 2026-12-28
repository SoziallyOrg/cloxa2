import { redirect } from "next/navigation";

import { t } from "@cloxa/i18n";

import { AuthShell } from "@/components/auth/AuthShell";
import { CodeForm } from "@/components/auth/CodeForm";
import { MfaHelp } from "@/components/auth/MfaHelp";
import { SessionActions } from "@/components/auth/SessionActions";
import { verifyTotp } from "@/lib/auth/actions/mfa";
import { hasVerifiedTotp, requirePrivilegedRole } from "@/lib/auth/context";
import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle("mfa.verifyTitle");

export default async function MfaVerifyPage() {
  const context = await requirePrivilegedRole();
  if (!(await hasVerifiedTotp())) redirect("/manage/beveiliging/instellen");

  return (
    <AuthShell
      title={t("mfa.verifyTitle")}
      intro={<p className="text-body text-ink-2">{t("mfa.verifyIntro")}</p>}
    >
      <CodeForm
        id="mfa-verify-code"
        label={t("mfa.codeLabel")}
        hint={t("mfa.codeHint")}
        submitLabel={t("mfa.verifySubmit")}
        action={verifyTotp}
      />
      <MfaHelp role={context.membership.role} />
      <SessionActions />
    </AuthShell>
  );
}
