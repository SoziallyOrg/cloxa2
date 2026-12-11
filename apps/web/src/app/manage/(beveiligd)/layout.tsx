import type { ReactNode } from "react";

import { t } from "@cloxa/i18n";

import { shortDisplayName } from "@/components/employee/account-name";
import { ManageFrame } from "@/components/manage/ManageFrame";
import { PendingInvitationNotice } from "@/components/shell/PendingInvitationNotice";
import { requireManager } from "@/lib/auth/context";
import { loadPendingInvitations } from "@/lib/auth/pending-invitations";
import { organizationToShow } from "@/lib/auth/routing";
import { loadClockBar } from "@/lib/clock/bar";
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
  const [employeeResult, pendingResult, clockBar, invitations] = await Promise.all([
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
    context.employeeId ? loadClockBar(context.employeeId) : Promise.resolve(null),
    // A new employer's invitation never blocks this organization: it is a notice.
    loadPendingInvitations(supabase),
  ]);
  // Both are niceties in the frame: a failed read shows less, never an error page.
  const fullName =
    employeeResult.data?.display_name ?? context.claims.email ?? t("account.open");
  const pendingRequests = pendingResult.count;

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
      <PendingInvitationNotice invitations={invitations} />
      {children}
    </ManageFrame>
  );
}
