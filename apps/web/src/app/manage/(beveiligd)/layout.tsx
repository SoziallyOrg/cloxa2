import type { ReactNode } from "react";

import { t } from "@cloxa/i18n";

import { shortDisplayName } from "@/components/employee/account-name";
import { ClosedOrganizationBanner } from "@/components/manage/ClosedOrganizationBanner";
import { ManageFrame } from "@/components/manage/ManageFrame";
import { requireManager } from "@/lib/auth/context";
import { loadClockBar } from "@/lib/clock/bar";
import { loadClosedAt } from "@/lib/manage/closed-at";
import { closedOrganizationNotice } from "@/lib/manage/closed-organization";
import { loadPendingCount } from "@/lib/manage/pending-count";
import { createClient } from "@/lib/supabase/server";

/** aal2, MFA at most 12 hours old and activity in the last 30 minutes. */
export default async function SecuredManageLayout({
  children,
}: {
  children: ReactNode;
}) {
  const context = await requireManager();
  const organizationId = context.membership.organizationId;
  const supabase = await createClient();
  const [employeeResult, pendingResult, closedAt] = await Promise.all([
    context.employeeId
      ? supabase
          .from("employees")
          .select("display_name")
          .eq("id", context.employeeId)
          .eq("organization_id", organizationId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    // Shared with Vandaag through cache(): one count per request.
    loadPendingCount(organizationId),
    // Set once the operator closed the organization (ADR 018).
    loadClosedAt(organizationId),
  ]);
  // A manager who also clocks sees the clock bar while clocked in. Not in a closed
  // organization: nobody can clock there any more.
  const clockBar =
    context.employeeId && closedAt === null
      ? await loadClockBar(context.employeeId)
      : null;
  // Both are niceties in the frame: a failed read shows less, never an error page.
  const fullName =
    employeeResult.data?.display_name ?? context.claims.email ?? t("account.open");
  const pendingRequests = pendingResult.count;
  const closedNotice = closedOrganizationNotice(closedAt);

  return (
    <ManageFrame
      account={{
        fullName,
        shortName: employeeResult.data
          ? shortDisplayName(employeeResult.data.display_name)
          : fullName,
        canClock: context.employeeId !== null,
        employeeId: context.employeeId,
      }}
      pendingRequests={pendingRequests}
      canAdmin={
        context.membership.role === "owner" || context.membership.role === "admin"
      }
      clockBar={clockBar}
    >
      {closedNotice ? <ClosedOrganizationBanner notice={closedNotice} /> : null}
      {children}
    </ManageFrame>
  );
}
