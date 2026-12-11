import type { ReactNode } from "react";

import { AppFreshness } from "@/components/clock/AppFreshness";
import { AccountProvider } from "@/components/employee/Account";
import { shortDisplayName } from "@/components/employee/account-name";
import { EmployeeFrame } from "@/components/employee/EmployeeNav";
import { RegisterShellWorker } from "@/components/offline/ShellWorker";
import { PendingInvitationNotice } from "@/components/shell/PendingInvitationNotice";
import { requireEmployeeArea } from "@/lib/auth/context";
import { loadPendingInvitations } from "@/lib/auth/pending-invitations";
import { isPrivileged, organizationToShow } from "@/lib/auth/routing";
import { loadClockBar } from "@/lib/clock/bar";
import { nowMs } from "@/lib/clock/now";
import { loadManagerChanges } from "@/lib/employee/manager-changes-load";
import { createClient } from "@/lib/supabase/server";

/** `/app/**`: an active membership with an employee row. */
export default async function EmployeeAppLayout({ children }: { children: ReactNode }) {
  const context = await requireEmployeeArea();
  const supabase = await createClient();
  const [
    employeeResult,
    pendingResult,
    decidedResult,
    clockBar,
    invitations,
    managerChanges,
  ] = await Promise.all([
    supabase
      .from("employees")
      .select("display_name")
      .eq("id", context.employeeId)
      .single(),
    supabase
      .from("correction_requests")
      .select("id", { count: "exact", head: true })
      .eq("employee_id", context.employeeId)
      .eq("status", "pending"),
    // The newest decision (manager-made changes included): the "new answer" marker.
    supabase
      .from("correction_requests")
      .select("decided_at")
      .eq("employee_id", context.employeeId)
      .neq("status", "pending")
      .not("decided_at", "is", null)
      .order("decided_at", { ascending: false })
      .limit(1),
    // Shown off the Klok screen while clocked in; a failed read just hides it.
    loadClockBar(context.employeeId),
    // A new employer's invitation never blocks this organization: it is a notice.
    loadPendingInvitations(supabase),
    // What a manager changed in this person's hours: the Klok notice.
    loadManagerChanges(supabase, context.employeeId, nowMs()),
  ]);
  const { data: employee, error } = employeeResult;
  if (error) throw new Error(`employee_unavailable:${error.code}`);
  // The badge is a nicety: a failed count shows none rather than an error page.
  const pendingQuestions = pendingResult.error ? 0 : (pendingResult.count ?? 0);
  const latestDecidedAt = decidedResult.error
    ? null
    : (decidedResult.data[0]?.decided_at ?? null);

  return (
    <AccountProvider
      account={{
        employeeId: context.employeeId,
        shortName: shortDisplayName(employee.display_name),
        fullName: employee.display_name,
      }}
    >
      <EmployeeFrame
        pendingQuestions={pendingQuestions}
        employeeId={context.employeeId}
        latestDecidedAt={latestDecidedAt}
        managerChanges={managerChanges}
        canManage={isPrivileged(context.membership.role)}
        organizationName={organizationToShow(context.memberships, context.membership)}
        clockBar={clockBar}
      >
        <RegisterShellWorker />
        <AppFreshness />
        <PendingInvitationNotice invitations={invitations} />
        {children}
      </EmployeeFrame>
    </AccountProvider>
  );
}
