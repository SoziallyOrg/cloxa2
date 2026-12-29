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
import { ArrivalNotice } from "@/components/ui/ArrivalNotice";
import type { ToolbarFilter, ToolbarSort } from "@/components/ui/ListToolbar";
import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import { SegmentNav } from "@/components/ui/SegmentNav";
import { requireManager } from "@/lib/auth/context";
import { nowMs } from "@/lib/clock/now";
import { parseListParams } from "@/lib/list/filter-state";
import { employeeHref } from "@/lib/manage/correction-link";
import { STATUTE_LABEL_KEY, STATUTE_OPTIONS } from "@/lib/manage/labels";
import {
  accessChoices,
  answerableValues,
  effectiveSort,
  filterTeam,
  sortTeam,
  SEGMENT_SORTS,
  TEAM_FILTER_KEYS,
  TEAM_SPEC,
  type TeamAccess,
  type TeamFilterRow,
  type TeamSegment,
} from "@/lib/manage/team-filters";
import { loadSitesByEmployee } from "@/lib/manage/site-assignments";
import { previewHold } from "@/lib/preview";
import { idGroups } from "@/lib/supabase/groups";
import { allPages } from "@/lib/supabase/paginate";
import { createClient } from "@/lib/supabase/server";

import { setEmployeePinAction } from "../medewerker/[id]/actions";
import {
  addStaffAction,
  inviteMemberAction,
  resendInvitationAction,
  revokeInvitationAction,
} from "./actions";
import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle("manageTeam.heading");

const ROLE_LABEL_KEY: Record<string, CatalogKey> = {
  owner: "manageTeam.roleOwner",
  admin: "manageTeam.roleAdmin",
  manager: "manageTeam.roleManager",
  employee: "manageTeam.roleEmployee",
};

/** "Laatst geklokt" looks back this far ("niet in 2 weken"). */
const LAST_CLOCK_DAYS = 14;

const ACCESS_LABEL_KEY = {
  actief: "manageTeam.accessActive",
  uitgenodigd: "manageTeam.accessInvited",
  geschorst: "manageTeam.accessSuspended",
  "geen-pincode": "manageTeam.accessNoPin",
} as const satisfies Record<TeamAccess, CatalogKey>;

const STATUS_LABEL_KEY: Record<string, CatalogKey> = {
  active: "manageTeam.statusActive",
  invited: "manageTeam.statusInvited",
  suspended: "manageTeam.statusSuspended",
  left: "manageTeam.statusLeft",
  noPin: "manageTeam.statusNoPin",
};

/** What the list needs per person: the filter facts, plus the row as drawn. */
type BuiltRow = TeamFilterRow & { readonly view: TeamListRow };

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

type EmployeeRow = {
  id: string;
  display_name: string;
  employee_code: string | null;
  statute: string;
  user_id: string | null;
  active: boolean;
  left_at: string | null;
};

type InvitationRow = {
  id: string;
  employee_id: string;
  email: string;
  role: string;
  expires_at: string;
  site_ids: string[];
};

/** Login status and role per user id, asked in groups that fit in one address. */
async function loadMemberships(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  userIds: readonly string[],
) {
  const groups = await Promise.all(
    idGroups(userIds).map(async (ids) => {
      const { data, error } = await supabase
        .from("memberships")
        .select("user_id, status, role")
        .eq("organization_id", organizationId)
        .in("user_id", ids);
      if (error) throw new Error(`memberships_unavailable:${error.code}`);
      return data;
    }),
  );
  return groups.flat();
}

/** "Laatste klok" per person (text for the list, instant for sorting); people without an event since `since` have no entry. */
async function loadLastClocks(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  employeeIds: readonly string[],
  since: string,
): Promise<Map<string, { text: string; ms: number }>> {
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
  const lastClocks = new Map<string, { text: string; ms: number }>();
  for (const rows of await Promise.all(requests)) {
    for (const row of rows) {
      const at = new Date(row.occurredAt);
      lastClocks.set(row.employeeId, {
        text: `${formatBrusselsShortDate(at)} ${formatBrusselsTime(at)}`,
        ms: at.getTime(),
      });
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
  // Managers only see their own membership (RLS): roles, and whether someone
  // else is invited or suspended, are for owners and admins.
  const canSeeRoles =
    context.membership.role === "owner" || context.membership.role === "admin";
  const listValues = answerableValues(parseListParams(TEAM_SPEC, params), canSeeRoles);
  const segment = (listValues.toon ?? "actief") as TeamSegment;
  const justInvited = Number(params["verstuurd"]) > 0;
  const supabase = await createClient();
  // A manager of several organizations can read all of them through RLS:
  // every query is scoped to the active one.
  const organizationId = context.membership.organizationId;

  // The four organization reads need nothing from each other. Those that grow
  // with the organization are paged.
  const [
    employeeRows,
    { data: siteRows, error: sitesError },
    siteIdsByEmployee,
    invitationRows,
  ] = await Promise.all([
    allPages<EmployeeRow>("employees", (from, to) =>
      supabase
        .from("employees")
        .select("id, display_name, employee_code, statute, user_id, active, left_at")
        .eq("organization_id", organizationId)
        .order("display_name")
        .order("id")
        .range(from, to),
    ),
    supabase
      .from("sites")
      .select("id, name")
      .eq("organization_id", organizationId)
      .eq("active", true)
      .order("name"),
    loadSitesByEmployee(supabase, organizationId),
    // "linked" invitations (the auth user exists but hasn't accepted yet) are
    // still outstanding, exactly like "pending" ones elsewhere in the schema
    // (see the invitations' own uniqueness checks).
    allPages<InvitationRow>("invitations", (from, to) =>
      supabase
        .from("invitations")
        .select("id, employee_id, email, role, expires_at, site_ids")
        .eq("organization_id", organizationId)
        .in("status", ["pending", "linked"])
        .order("created_at", { ascending: true })
        .order("id")
        .range(from, to),
    ),
  ]);
  if (sitesError) throw new Error(`sites_unavailable:${sitesError.code}`);
  const siteNames = new Map(siteRows.map((site) => [site.id, site.name]));
  /** The names of a person's active sites, in the sites' own (alphabetical) order. */
  const siteNamesOf = (employeeId: string): string[] => {
    const ids = siteIdsByEmployee.get(employeeId);
    if (!ids) return [];
    return siteRows.filter((site) => ids.has(site.id)).map((site) => site.name);
  };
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
  // list says "niet in 2 weken", not "never". PINs: who has one (never the hash);
  // RLS limits this to people the caller sees. Only the in-service list needs them.
  const [staffSites, membershipRows, lastClockByEmployee, pinRows] = await Promise.all([
    managedSites(supabase, context, siteRows),
    loadMemberships(supabase, organizationId, shownUserIds),
    showsPeople
      ? loadLastClocks(
          supabase,
          organizationId,
          shown.map((employee) => employee.id),
          new Date(now - LAST_CLOCK_DAYS * 24 * 3600 * 1000).toISOString(),
        )
      : Promise.resolve(new Map<string, { text: string; ms: number }>()),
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
  const membershipStatusByUser = new Map(
    membershipRows.map((row) => [row.user_id, row.status]),
  );
  const roleByUser = new Map(membershipRows.map((row) => [row.user_id, row.role]));
  const employeesWithPin = new Set(pinRows.map((row) => row.employee_id));

  function statusOf(employee: {
    user_id: string | null;
    id: string;
    left_at: string | null;
    active: boolean;
  }): "active" | "invited" | "suspended" | "left" | "noPin" | "unknown" {
    if (employee.left_at !== null) return "left";
    const status = employee.user_id
      ? membershipStatusByUser.get(employee.user_id)
      : undefined;
    if (status === "suspended") return "suspended";
    if (status === "invited") return "invited";
    if (status === undefined) {
      if (invitationByEmployee.has(employee.id)) return "invited";
      // A login whose membership this viewer may not read: not ours to call active.
      if (employee.user_id) return canSeeRoles ? "active" : "unknown";
    }
    if (employee.user_id) return "active";
    // No login, no open invitation and no PIN: this person cannot clock in anywhere.
    return employee.active && !employeesWithPin.has(employee.id) ? "noPin" : "active";
  }

  function subtitleOf(employee: { id: string; statute: string }): string {
    const sites = siteNamesOf(employee.id).join(", ");
    const statute = t(STATUTE_LABEL_KEY[employee.statute] ?? "manageTeam.statuteOther");
    return [sites, statute].filter(Boolean).join(" · ");
  }

  // The nav state shows what really applies (a sort that does not exist on this
  // segment is dropped); a person's page leads back to exactly this list.
  const sorting = effectiveSort(segment, listValues);
  const navValues = { ...listValues, sort: sorting.sort, dir: sorting.dir };

  const ACCESS_OF = {
    active: "actief",
    invited: "uitgenodigd",
    suspended: "geschorst",
    noPin: "geen-pincode",
    left: "actief",
    unknown: null,
  } as const satisfies Record<ReturnType<typeof statusOf>, TeamAccess | null>;

  let built: BuiltRow[];
  let empty: { title: string; body: string };
  if (segment === "uitgenodigd") {
    const employeeById = new Map(employeeRows.map((row) => [row.id, row]));
    built = invitationRows.map((invitation) => {
      // An open invitation past its date can still be sent again (that renews it).
      const expired = Date.parse(invitation.expires_at) <= now;
      const date = formatBrusselsDate(new Date(invitation.expires_at));
      const employee = employeeById.get(invitation.employee_id);
      // This list is about the invitation: the site filter works on the sites
      // chosen in it.
      const siteIds = invitation.site_ids;
      return {
        name: employee?.display_name ?? invitation.email,
        statute: employee?.statute ?? null,
        access: "uitgenodigd",
        siteIds,
        lastClockMs: null,
        leftAt: null,
        view: {
          id: invitation.id,
          name: employee?.display_name ?? invitation.email,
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
          statute: employee
            ? t(STATUTE_LABEL_KEY[employee.statute] ?? "manageTeam.statuteOther")
            : null,
          sites: siteIds.flatMap((id) => siteNames.get(id) ?? []),
          lastClock: null,
        },
      };
    });
    empty = { title: t("manageTeam.noInvited"), body: t("manageTeam.noInvitedBody") };
  } else {
    const left = segment === "uit-dienst";
    built = employeeRows
      .filter((employee) =>
        left ? employee.left_at !== null : employee.left_at === null,
      )
      .map((employee) => {
        const status = statusOf(employee);
        const lastClock = lastClockByEmployee.get(employee.id) ?? null;
        return {
          name: employee.display_name,
          statute: employee.statute,
          access: ACCESS_OF[status],
          siteIds: [...(siteIdsByEmployee.get(employee.id) ?? [])],
          lastClockMs: lastClock?.ms ?? null,
          leftAt: employee.left_at,
          view: {
            id: employee.id,
            name: employee.display_name,
            code: employee.employee_code,
            subtitle: subtitleOf(employee),
            status:
              left && employee.left_at
                ? formatBrusselsDate(new Date(`${employee.left_at}T12:00:00Z`))
                : status === "active" || status === "unknown"
                  ? null
                  : t(STATUS_LABEL_KEY[status] ?? "manageTeam.statusActive"),
            // The same dash for everybody without news: "Actief" beside some and
            // a dash beside others would look like a difference.
            statusUnknown:
              !canSeeRoles && (status === "active" || status === "unknown"),
            href: employeeHref(employee.id, { place: "team", filters: navValues }),
            role:
              canSeeRoles && employee.user_id && roleByUser.has(employee.user_id)
                ? t(
                    ROLE_LABEL_KEY[roleByUser.get(employee.user_id)!] ??
                      "manageTeam.roleEmployee",
                  )
                : null,
            statute: t(
              STATUTE_LABEL_KEY[employee.statute] ?? "manageTeam.statuteOther",
            ),
            sites: siteNamesOf(employee.id),
            lastClock: lastClock?.text ?? null,
          },
        };
      });
    empty = left
      ? { title: t("manageTeam.noLeftEmployees"), body: t("manageTeam.noLeftBody") }
      : {
          title: t("manageTeam.noActiveEmployees"),
          body: t("manageTeam.noActiveBody"),
        };
  }

  // Filters and sort run here, so the URL alone decides the list; the name
  // and code search is the list's own (it never reaches the URL).
  const rows: TeamListRow[] = sortTeam(
    filterTeam(built, segment, listValues),
    sorting.sort,
    sorting.dir,
  ).map((row) => row.view);

  const filters: ToolbarFilter[] = [
    ...(siteRows.length > 1
      ? [
          {
            kind: "select" as const,
            key: "site",
            label: t("manage.siteFilterLabel"),
            allLabel: t("manage.siteFilterAll"),
            options: siteRows.map((site) => ({ value: site.id, label: site.name })),
            primary: true,
          },
        ]
      : []),
    {
      kind: "select",
      key: "statuut",
      label: t("manageTeam.filterStatute"),
      allLabel: t("manageTeam.filterStatuteAll"),
      options: STATUTE_OPTIONS.map((option) => ({
        value: option.value,
        label: t(option.labelKey),
      })),
    },
    ...(segment === "actief"
      ? [
          {
            kind: "select" as const,
            key: "toegang",
            label: t("manageTeam.filterAccess"),
            allLabel: t("manageTeam.filterAccessAll"),
            options: accessChoices(canSeeRoles).map((value) => ({
              value,
              label: t(ACCESS_LABEL_KEY[value]),
            })),
          },
        ]
      : []),
  ];

  const SORT_OPTIONS = {
    "naam:asc": t("manageTeam.sortNameAsc"),
    "naam:desc": t("manageTeam.sortNameDesc"),
    "klok:desc": t("manageTeam.sortLastClockDesc"),
    "klok:asc": t("manageTeam.sortLastClockAsc"),
    "vertrek:desc": t("manageTeam.sortLeftDesc"),
    "vertrek:asc": t("manageTeam.sortLeftAsc"),
  } as const;
  const sort: ToolbarSort = {
    mobileOnly: true,
    options: Object.entries(SORT_OPTIONS)
      .filter(([value]) =>
        SEGMENT_SORTS[segment].some((allowed) => value.startsWith(`${allowed}:`)),
      )
      .map(([value, label]) => ({ value, label })),
  };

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
    <PageContent>
      <>
        <NavBar
          title={t("manageTeam.heading")}
          refresh={{ at: now }}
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
          <SegmentNav
            label={t("manageTeam.filterLabel")}
            options={segments}
            value={segment}
          >
            {justInvited && segment === "uitgenodigd" ? (
              <ArrivalNotice param="verstuurd">{t("manageTeam.invited")}</ArrivalNotice>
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
              segment={segment}
              rows={rows}
              segmentIsEmpty={built.length === 0}
              nav={{
                basePath: "/manage/team",
                spec: TEAM_SPEC,
                values: navValues,
                filterKeys: TEAM_FILTER_KEYS,
              }}
              filters={filters}
              sort={sort}
              empty={empty}
              showRoles={canSeeRoles}
              revokeAction={revokeInvitationAction}
              resendAction={resendInvitationAction}
            />
          </SegmentNav>
        </div>
      </>
    </PageContent>
  );
}
