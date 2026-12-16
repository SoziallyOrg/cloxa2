import { redirect } from "next/navigation";

import { hasLeaverRecords, myClosedOrganizations } from "@cloxa/db";
import { formatBrusselsDate, t } from "@cloxa/i18n";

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
  const supabase = await createClient();
  const canDownload = await hasLeaverRecords(supabase);

  // A closed organization (ADR 018) suspended its people: say so calmly instead of
  // "no access". A failed read just shows the general text.
  const closed = await myClosedOrganizations(supabase).catch(() => []);

  return (
    <AuthShell
      title={
        closed.length > 0 ? t("closedOrg.employeeTitle") : t("access.noAccessTitle")
      }
      intro={
        closed.length > 0 ? (
          <div className="flex flex-col gap-3">
            {closed.map((organization) => (
              <p
                key={`${organization.organization_name}-${organization.closed_at}`}
                className="text-body text-ink-2"
              >
                {t("closedOrg.employeeBody", {
                  organization: organization.organization_name,
                  closed: formatBrusselsDate(new Date(organization.closed_at)),
                })}
              </p>
            ))}
          </div>
        ) : (
          <p className="text-body text-ink-2">{t("access.noAccessBody")}</p>
        )
      }
    >
      {canDownload ? (
        <div className="flex flex-col gap-2">
          {closed.length > 0 ? null : (
            <p className="text-body text-ink-2">{t("access.leaverExportBody")}</p>
          )}
          <a
            href="/mijn-gegevens"
            download
            className={buttonClassName("secondary", "lg", true)}
          >
            {closed.length > 0
              ? t("closedOrg.downloadLink")
              : t("access.leaverExportLink")}
          </a>
          <p className="text-subhead text-ink-2">{t("access.leaverExportFormat")}</p>
        </div>
      ) : null}
      <SessionActions />
    </AuthShell>
  );
}
