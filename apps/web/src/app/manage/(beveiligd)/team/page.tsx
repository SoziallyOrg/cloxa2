import { SCHEDULES_FOR_MAX_EMPLOYEES, lastClockEvents } from "@cloxa/db";
import {
  formatBrusselsDate,
  formatBrusselsShortDate,
  formatBrusselsTime,
  t,
  type CatalogKey,
} from "@cloxa/i18n";

import { InviteSheet } from "@/components/manage/InviteSheet";
import { StaffSheet } from "@/components/manage/StaffSheet";
import { TeamList, type TeamListRow } from "@/components/manage/TeamList";
import { NavBar } from "@/components/ui/NavBar";
import { Notice } from "@/components/ui/Notice";
import { PageTransition } from "@/components/ui/PageTransition";
import { PullToRefresh } from "@/components/ui/PullToRefresh";
import { SegmentNav } from "@/components/ui/SegmentNav";
import { requireManager } from "@/lib/auth/context";
import { nowMs } from "@/lib/clock/now";
import { STATUTE_LABEL_KEY } from "@/lib/manage/labels";
import { previewHold } from "@/lib/preview";
import { allPages } from "@/lib/supabase/paginate";
import { createClient } from "@/lib/supabase/server";

import { setEmployeePinAction } from "../medewerker/[id]/actions";
import {
  addStaffAction,
  inviteMemberAction,
  resendInvitationAction,
  revokeInvitationAction,
} from "./actions";

const ROLE_LABEL_KEY: Record<string, CatalogKey> = {
  owner: "manageTeam.roleOwner",
  admin: "manageTeam.roleAdmin",
  manager: "manageTeam.roleManager",
  employee: "manageTeam.roleEmployee",
};

/** "Laatste klok" looks back this far; older than that shows a dash. */
const LAST_CLOCK_DAYS = 14;

const STATUS_LABEL_KEY: Record<string, CatalogKey> = {
  active: "manageTeam.statusActive",
  invited: "manageTeam.statusInvited",
  suspended: "manageTeam.statusSuspended",
  left: "manageTeam.statusLeft",
  noPin: "manageTeam.statusNoPin",
};

/** `?toon=`: the segment. In service (the default), open invitations, or left. */
const SEGMENTS = ["actief", "uitgenodigd", "uit-dienst"] as const;
type Segment = (typeof SEGMENTS)[number];

/** All active sites for owners and admins; the managed ones for a manager. */
async function managedSites(
  supabase: Awaited<ReturnType<typeof createClient>>,
  context: Awaited<ReturnType<typeof requireManager>>,
  sites: readonly { id: string; name: string }[],
): Promise<{ id: string; name: string }[]> {
  if (context.membership.role === "owner" || context.membership.role === "admin") {
    return [...sites];
  }
  const { data, error } = await supabase
    .from("site_assignments")
    .select("site_id")
    .eq("organization_id", context.membership.organizationId)
    .eq("membership_id", context.membership.id);
  if (error) throw new Error(`managed_sites_unavailable:${error.code}`);
  const managed = new Set(data.map((row) => row.site_id));
  return sites.filter((site) => managed.has(site.id));
}

/** "Laatste klok" per person, formatted for the list; people without an event since `since` have no entry. */
async function loadLastClocks(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  employeeIds: readonly string[],
  since: string,
): Promise<Map<string, string>> {
  const requests: ReturnType<typeof lastClockEvents>[] = [];
  for (
    let index = 0;
    index < employeeIds.length;
    index += SCHEDULES_FOR_MAX_EMPLOYEES
  ) {
    requests.push(
      lastClockEvents(supabase, {
        organizationId,
        employeeIds: employeeIds.slice(index, index + SCHEDULES_FOR_MAX_EMPLOYEES),
        since,
      }),
    );
  }
  const lastClocks = new Map<string, string>();
  for (const rows of await Promise.all(requests)) {
    for (const row of rows) {
      const at = new Date(row.occurredAt);
      lastClocks.set(
        row.employeeId,
        `${formatBrusselsShortDate(at)} ${formatBrusselsTime(at)}`,
      );
    }
  }
  return lastClocks;
}

export default async function ManageTeamPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await requireManager();
  await previewHold();
  const params = await searchParams;
  const segment: Segment =
    SEGMENTS.find((candidate) => candidate === params["toon"]) ?? "actief";
  const justInvited = params["verstuurd"] === "1";
  const supabase = await createClient();
  // A manager of several organizations can read all of them through RLS:
  // every query is scoped to the active one.
  const organizationId = context.membership.organizationId;

  // The four organization reads need nothing from each other.
  const [
    { data: employeeRows, error: employeesError },
    { data: siteRows, error: sitesError },
    { data: assignmentRows, error: assignmentsError },
    // "linked" invitations (the auth user exists but hasn't accepted yet) are
    // still outstanding, exactly like "pending" ones elsewhere in the schema
    // (see the invitations' own uniqueness checks).
    { data: invitationRows, error: invitationsError },
  ] = await Promise.all([
    supabase
      .from("employees")
      .select("id, display_name, employee_code, statute, user_id, active, left_at")
      .eq("organization_id", organizationId)
      .order("display_name"),
    supabase
      .from("sites")
      .select("id, name")
      .eq("organization_id", organizationId)
      .eq("active", true)
      .order("name"),
    supabase
      .from("site_assignments")
      .select("employee_id, site_id")
      .eq("organization_id", organizationId)
      .not("employee_id", "is", null),
    supabase
      .from("invitations")
      .select("id, employee_id, email, role, created_at, expires_at")
      .eq("organization_id", organizationId)
      .in("status", ["pending", "linked"])
      .order("created_at", { ascending: true }),
  ]);
  if (employeesError) throw new Error(`employees_unavailable:${employeesError.code}`);
  if (sitesError) throw new Error(`sites_unavailable:${sitesError.code}`);
  if (assignmentsError) {
    throw new Error(`site_assignments_unavailable:${assignmentsError.code}`);
  }
  if (invitationsError) {
    throw new Error(`invitations_unavailable:${invitationsError.code}`);
  }
  const siteNames = new Map(siteRows.map((site) => [site.id, site.name]));
  const sitesByEmployee = new Map<string, string[]>();
  for (const row of assignmentRows) {
    if (row.employee_id === null) continue;
    const list = sitesByEmployee.get(row.employee_id) ?? [];
    const name = siteNames.get(row.site_id);
    if (name) list.push(name);
    sitesByEmployee.set(row.employee_id, list);
  }
  const invitationByEmployee = new Map(
    invitationRows.map((invitation) => [invitation.employee_id, invitation]),
  );
  const now = nowMs();

  // Only the people on screen need logins, last clock and PIN status: the
  // invitations segment shows none of them.
  const showsPeople = segment !== "uitgenodigd";
  const shown = showsPeople
    ? employeeRows.filter((employee) =>
        segment === "uit-dienst"
          ? employee.left_at !== null
          : employee.left_at === null,
      )
    : [];
  const shownUserIds = shown
    .map((employee) => employee.user_id)
    .filter((id): id is string => id !== null);

  // Independent reads, started together. A manager can only put new staff on
  // the sites they manage (the database checks it again), so only those are
  // offered. Last clock: the newest event of the last two weeks per person
  // (one row each, RLS-like visibility in the database); older than that the
  // list shows a dash, not "never". PINs: who has one (never the hash); RLS
  // limits this to people the caller sees. Only the in-service list needs them.
  const [staffSites, membershipResult, lastClocks, pinRows] = await Promise.all([
    managedSites(supabase, context, siteRows),
    shownUserIds.length === 0
      ? Promise.resolve({ data: [], error: null })
      : supabase
          .from("memberships")
          .select("user_id, status, role")
          .eq("organization_id", organizationId)
          .in("user_id", shownUserIds),
    showsPeople
      ? loadLastClocks(
          supabase,
          organizationId,
          shown.map((employee) => employee.id),
          new Date(now - LAST_CLOCK_DAYS * 24 * 3600 * 1000).toISOString(),
        )
      : Promise.resolve(new Map<string, string>()),
    segment === "actief"
      ? allPages<{ employee_id: string }>("employee_pins", (from, to) =>
          supabase
            .from("employee_pins")
            .select("employee_id")
            .eq("organization_id", organizationId)
            .order("employee_id")
            .range(from, to),
        )
      : Promise.resolve<{ employee_id: string }[]>([]),
  ]);
  const { data: membershipRows, error: membershipsError } = membershipResult;
  if (membershipsError) {
    throw new Error(`memberships_unavailable:${membershipsError.code}`);
  }
  const membershipStatusByUser = new Map(
    membershipRows.map((row) => [row.user_id, row.status]),
  );
  // Managers only see their own membership (RLS): the role column is for
  // owners and admins.
  const canSeeRoles =
    context.membership.role === "owner" || context.membership.role === "admin";
  const roleByUser = new Map(membershipRows.map((row) => [row.user_id, row.role]));
  const lastClockByEmployee = lastClocks;
  const employeesWithPin = new Set(pinRows.map((row) => row.employee_id));

  function statusOf(employee: {
    user_id: string | null;
    id: string;
    left_at: string | null;
    active: boolean;
  }): "active" | "invited" | "suspended" | "left" | "noPin" {
    if (employee.left_at !== null) return "left";
    if (employee.user_id) {
      const status = membershipStatusByUser.get(employee.user_id);
      if (status === "suspended") return "suspended";
      if (status === "invited") return "invited";
      return "active";
    }
    if (invitationByEmployee.has(employee.id)) return "invited";
    // No login, no open invitation and no PIN: this person cannot clock in anywhere.
    return employee.active && !employeesWithPin.has(employee.id) ? "noPin" : "active";
  }

  function subtitleOf(employee: { id: string; statute: string }): string {
    const sites = (sitesByEmployee.get(employee.id) ?? []).join(", ");
    const statute = t(STATUTE_LABEL_KEY[employee.statute] ?? "manageTeam.statuteOther");
    return [sites, statute].filter(Boolean).join(" · ");
  }

  const employeeNames = new Map(employeeRows.map((row) => [row.id, row.display_name]));

  let rows: TeamListRow[];
  let empty: { title: string; body: string };
  if (segment === "uitgenodigd") {
    rows = invitationRows.map((invitation) => {
      // An open invitation past its date can still be sent again (that renews it).
      const expired = Date.parse(invitation.expires_at) <= now;
      const date = formatBrusselsDate(new Date(invitation.expires_at));
      return {
        id: invitation.id,
        name: employeeNames.get(invitation.employee_id) ?? invitation.email,
        code: null,
        subtitle: t(
          expired ? "manageTeam.invitedEmailExpired" : "manageTeam.invitedEmailUntil",
          {
            email: invitation.email,
            date,
          },
        ),
        status: t(expired ? "manageTeam.statusExpired" : "manageTeam.statusInvited"),
        href: null,
        invitationId: invitation.id,
        role: ROLE_LABEL_KEY[invitation.role]
          ? t(ROLE_LABEL_KEY[invitation.role]!)
          : null,
        statute: null,
        sites: [],
        lastClock: null,
      };
    });
    empty = { title: t("manageTeam.noInvited"), body: t("manageTeam.noInvitedBody") };
  } else {
    const left = segment === "uit-dienst";
    rows = employeeRows
      .filter((employee) =>
        left ? employee.left_at !== null : employee.left_at === null,
      )
      .map((employee) => ({
        id: employee.id,
        name: employee.display_name,
        code: employee.employee_code,
        subtitle: subtitleOf(employee),
        status:
          left && employee.left_at
            ? formatBrusselsDate(new Date(`${employee.left_at}T12:00:00Z`))
            : statusOf(employee) === "active"
              ? null
              : t(STATUS_LABEL_KEY[statusOf(employee)] ?? "manageTeam.statusActive"),
        href: `/manage/medewerker/${employee.id}`,
        role:
          canSeeRoles && employee.user_id && roleByUser.has(employee.user_id)
            ? t(
                ROLE_LABEL_KEY[roleByUser.get(employee.user_id)!] ??
                  "manageTeam.roleEmployee",
              )
            : null,
        statute: t(STATUTE_LABEL_KEY[employee.statute] ?? "manageTeam.statuteOther"),
        sites: sitesByEmployee.get(employee.id) ?? [],
        lastClock: lastClockByEmployee.get(employee.id) ?? null,
      }));
    empty = left
      ? { title: t("manageTeam.noLeftEmployees"), body: t("manageTeam.noLeftBody") }
      : {
          title: t("manageTeam.noActiveEmployees"),
          body: t("manageTeam.noActiveBody"),
        };
  }

  const canInvitePrivilegedRoles =
    context.membership.role === "owner" || context.membership.role === "admin";

  const segments = [
    { value: "actief", label: t("manageTeam.filterActive"), href: "/manage/team" },
    {
      value: "uitgenodigd",
      label: t("manageTeam.filterInvited"),
      href: "/manage/team?toon=uitgenodigd",
    },
    {
      value: "uit-dienst",
      label: t("manageTeam.filterLeft"),
      href: "/manage/team?toon=uit-dienst",
    },
  ] as const;

  return (
    <PageTransition>
      <PullToRefresh>
        <NavBar
          title={t("manageTeam.heading")}
          trailing={
            <InviteSheet
              sites={siteRows}
              canInvitePrivilegedRoles={canInvitePrivilegedRoles}
              canInviteAdmins={context.membership.role === "owner"}
              action={inviteMemberAction}
            />
          }
        />
        <div className="flex flex-col gap-5 px-gutter pb-10 md:px-gutter-desktop">
          <div className="max-w-readable">
            <SegmentNav
              key={segment}
              label={t("manageTeam.filterLabel")}
              options={segments}
              value={segment}
            />
          </div>
          {justInvited && segment === "uitgenodigd" ? (
            <Notice tone="success">{t("manageTeam.invited")}</Notice>
          ) : null}
          <div className="max-w-readable">
            <StaffSheet
              sites={staffSites}
              addAction={addStaffAction}
              pinAction={setEmployeePinAction}
            />
          </div>
          <TeamList
            key={segment}
            rows={rows}
            empty={empty}
            showRoles={canSeeRoles}
            siteNames={siteRows.map((site) => site.name)}
            revokeAction={revokeInvitationAction}
            resendAction={resendInvitationAction}
          />
        </div>
      </PullToRefresh>
    </PageTransition>
  );
}
