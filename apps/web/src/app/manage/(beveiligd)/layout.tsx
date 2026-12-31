import type { ReactNode } from "react";

import { t } from "@cloxa/i18n";

import { shortDisplayName } from "@/components/employee/account-name";
import { ClosedOrganizationBanner } from "@/components/manage/ClosedOrganizationBanner";
import { ManageFrame } from "@/components/manage/ManageFrame";
import { ReportActivity } from "@/components/manage/ReportActivity";
import { PendingInvitationNotice } from "@/components/shell/PendingInvitationNotice";
import {
  enforceLivePrivilegedSession,
  loadPrivilegedCheck,
  requireManagerGate,
} from "@/lib/auth/context";
import { loadPendingInvitations } from "@/lib/auth/pending-invitations";
import { organizationToShow } from "@/lib/auth/routing";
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
  const context = await requireManagerGate();
  const organizationId = context.membership.organizationId;
  const supabase = await createClient();
  const [
    employeeResult,
    pendingResult,
    loadedClockBar,
    invitations,
    closedAt,
    stillPrivileged,
  ] = await Promise.all([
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
    // A manager who also clocks sees the clock bar while clocked in.
    context.employeeId
      ? loadClockBar(context.membership.organizationId, context.employeeId)
      : Promise.resolve(null),
    // A new employer's invitation never blocks this organization: it is a notice.
    loadPendingInvitations(supabase),
    // Set once the operator closed the organization (ADR 018).
    loadClosedAt(organizationId),
    // Is the session still alive? Asked next to the reads above; shared with the page.
    loadPrivilegedCheck(organizationId),
  ]);
  // Revoked elsewhere (sign out everywhere, MFA reset): sign out, not an empty team.
  enforceLivePrivilegedSession(context, stillPrivileged);
  // Loaded in parallel, but hidden in a closed organization: nobody can clock there.
  const clockBar = closedAt === null ? loadedClockBar : null;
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
      organizationName={organizationToShow(context.memberships, context.membership)}
      clockBar={clockBar}
    >
      <ReportActivity />
      {closedNotice ? <ClosedOrganizationBanner notice={closedNotice} /> : null}
      <PendingInvitationNotice invitations={invitations} />
      {children}
    </ManageFrame>
  );
}
