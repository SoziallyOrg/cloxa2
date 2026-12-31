import Link from "next/link";
import { redirect } from "next/navigation";

import { t } from "@cloxa/i18n";

import { AuthShell } from "@/components/auth/AuthShell";
import { LoginForm } from "@/components/auth/LoginForm";
import { ClearShellCache } from "@/components/offline/ShellWorker";
import { getAuthContext } from "@/lib/auth/context";
import { safeNextPath } from "@/lib/auth/redirects";
import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle("login.title");

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await getAuthContext();
  if (context.kind !== "anonymous") redirect("/start");

  const params = await searchParams;
  const next = safeNextPath(params["next"]);
  const linkFailed = params["fout"] === "link";
  const signedOut = params["melding"] === "afgemeld";

  return (
    <AuthShell
      title={t("login.title")}
      intro={
        linkFailed ? (
          <p role="alert" className="text-body font-medium text-danger">
            {t("login.linkInvalid")}
          </p>
        ) : signedOut ? (
          <p role="status" className="text-body font-medium">
            {t("login.signedOut")}
          </p>
        ) : null
      }
    >
      <ClearShellCache />
      <LoginForm next={next} />
      <p className="text-center">
        <Link
          href="/privacy#rollen"
          className="focus-ring inline-flex min-h-touch-target items-center rounded-control px-3 text-subhead text-ink-2 underline"
        >
          {t("login.privacyLink")}
        </Link>
      </p>
    </AuthShell>
  );
}
