import { redirect } from "next/navigation";

import { hasLeaverRecords } from "@cloxa/db";
import { t } from "@cloxa/i18n";

import { AuthShell } from "@/components/auth/AuthShell";
import { SessionActions } from "@/components/auth/SessionActions";
import { requireSignedIn, routingState } from "@/lib/auth/context";
import { buttonClassName } from "@/components/ui/Button";
import { destinationFor } from "@/lib/auth/routing";
import { createClient } from "@/lib/supabase/server";

export default async function NoAccessPage() {
  const context = await requireSignedIn();
  const destination = destinationFor(routingState(context));
  if (destination !== "/geen-toegang") redirect(destination);

  // Someone who left their only employer keeps the JSON self-export until their
  // records are anonymised (ADR 016): one link, and only when there is something.
  const canDownload = await hasLeaverRecords(await createClient());

  return (
    <AuthShell
      title={t("access.noAccessTitle")}
      intro={<p className="text-body text-ink-2">{t("access.noAccessBody")}</p>}
    >
      {canDownload ? (
        <div className="flex flex-col gap-2">
          <p className="text-body text-ink-2">{t("access.leaverExportBody")}</p>
          <a
            href="/mijn-gegevens"
            download
            className={buttonClassName("secondary", "lg", true)}
          >
            {t("access.leaverExportLink")}
          </a>
          <p className="text-subhead text-ink-2">{t("access.leaverExportFormat")}</p>
        </div>
      ) : null}
      <SessionActions />
    </AuthShell>
  );
}
