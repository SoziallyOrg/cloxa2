import { notFound } from "next/navigation";
import Link from "next/link";
import type { Route } from "next";
import { Suspense } from "react";

import {
  CalendarDays,
  Download,
  Mail,
  PencilLine,
  Printer,
  UserRoundCog,
} from "lucide-react";

import { scheduleFor } from "@cloxa/db";
import { brusselsDayKey, deriveShifts, effectiveEvents } from "@cloxa/domain";
import {
  brusselsLocalToInstant,
  formatBrusselsDate,
  formatBrusselsShortDate,
  formatBrusselsTime,
  t,
  type CatalogKey,
} from "@cloxa/i18n";

import { fieldsToForm, fieldValue, modulesFor, type ModuleId } from "@cloxa/modules";

import { formatShiftRow } from "@/components/clock/shift-row";
import { ShiftTags } from "@/components/clock/ShiftTags";
import { ModuleFieldsSheet } from "@/components/modules/ModuleFieldsSheet";
import { ModuleSection } from "@/components/modules/ModuleSection";
import { DayOverrideSheet } from "@/components/manage/DayOverrideSheet";
import { EmployeeEdit } from "@/components/manage/EmployeeEdit";
import { EmployeeStatute } from "@/components/manage/EmployeeStatute";
import { InviteExisting } from "@/components/manage/InviteExisting";
import { ManagedSitesSheet } from "@/components/manage/ManagedSitesSheet";
import { RoleSheet } from "@/components/manage/RoleSheet";
import {
  OffboardSection,
  PinSection,
  ReinstateSection,
  SignOutSection,
} from "@/components/manage/EmploymentActions";
import { ArrivalNotice } from "@/components/ui/ArrivalNotice";
import { buttonClassName } from "@/components/ui/Button";
import { nextCount, pageLimit, parseListParams } from "@/lib/list/filter-state";
import { ListItem, Row, Section } from "@/components/ui/List";
import { SkeletonList, SkeletonRegion } from "@/components/ui/Skeleton";
import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import { PartBoundary } from "@/components/ui/PartBoundary";
import { StatusLine } from "@/components/ui/StatusLine";
import { WeekPager } from "@/components/ui/WeekPager";
import { requireManager } from "@/lib/auth/context";
import { isRole } from "@/lib/auth/routing";
import { nowMs } from "@/lib/clock/now";
import { openAtEnd, readToStop } from "@/lib/clock/read-to-stop";
import { addDays, correctionWindowDays } from "@/lib/corrections/days";
import { leaverGraceEnd, mayCorrect } from "@/lib/manage/correct-access";
import { mayPlan } from "@/lib/manage/plan-access";
import {
  correctedEmployeeId,
  correctionHref,
  employeeBackTarget,
  employeeHref,
  parseEmployeeReturn,
  returnQuery,
  scheduleHref,
} from "@/lib/manage/correction-link";
import type { OverviewState } from "@/lib/manage/overviews";
import { STATUTE_LABEL_KEY } from "@/lib/manage/labels";
import { assignableRolesFor, ROLE_LABEL_KEY } from "@/lib/manage/member-role";
import { CLOCK_EVENT_COLUMNS, clockEventFromRow } from "@/lib/modules/events";
import { loadEnabledModules, loadModuleData, loadYearFacts } from "@/lib/modules/load";
import { renderValue, viewModule } from "@/lib/modules/message";
import {
  effectiveRetentionYears,
  offboardConfirmLines,
} from "@/lib/manage/offboarding";
import { actorLine, resolveActorName } from "@/lib/manage/requests";
import {
  adjacentPages,
  isCorrectableDay,
  pageRange,
  resolvePageEnd,
} from "@/lib/manage/week";
import { previewHold } from "@/lib/preview";
import { formatWeeklyHours } from "@/lib/schedule/hours";
import { isLeadTimeShort } from "@/lib/schedule/lead-time";
import { dayRangeLabel } from "@/lib/schedule/week-range";
import { createClient } from "@/lib/supabase/server";

import { signOutEverywhereAction } from "../../../team/actions";
import {
  changeMemberRoleAction,
  inviteExistingEmployeeAction,
  offboardEmployeeAction,
  reinstateEmployeeAction,
  setEmployeePinAction,
  setManagerSitesAction,
  setModuleFieldsAction,
  setStatuteAction,
  updateEmployeeAction,
} from "../actions";
import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle("pageTitles.employee");

const DAY_MS = 24 * 3600 * 1000;
// The person page lists 14 Brussels days; `?tot=` pages back and forth.
const WINDOW_MS = 14 * DAY_MS;
const FETCH_BUFFER_MS = DAY_MS;
const SCHEDULE_DAYS_AHEAD = 6;

const STATUS_LABEL_KEY: Record<string, CatalogKey> = {
  pending: "questions.statusPending",
  approved: "questions.statusApproved",
  rejected: "questions.statusRejected",
  withdrawn: "questions.statusWithdrawn",
};

const range = (from: string, to: string) =>
  `${formatBrusselsTime(new Date(from))}–${formatBrusselsTime(new Date(to))}`;

/**
 * Owner/admin: who gave this record an app login, and when, so a login that
 * should not be there can be spotted (and removed). Read through RLS.
 */
async function loadAppAccess(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  employeeId: string,
): Promise<{ by: string | null; date: string } | null> {
  const { data: given, error: givenError } = await supabase
    .from("invitations")
    .select("invited_by, created_at")
    .eq("organization_id", organizationId)
    .eq("employee_id", employeeId)
    .eq("for_existing_employee", true)
    .in("status", ["pending", "linked", "accepted"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (givenError) throw new Error(`invitations_unavailable:${givenError.code}`);
  if (!given) return null;
  const { data: inviter } = await supabase
    .from("employees")
    .select("display_name")
    .eq("organization_id", organizationId)
    .eq("user_id", given.invited_by)
    .maybeSingle();
  return {
    by: inviter?.display_name ?? null,
    date: formatBrusselsDate(new Date(given.created_at)),
  };
}

const CORRECTIONS_PAGE = 30;
// Not `meer`: Vragen counts its own pages with that, and its filters are in this
// address too ("Terug naar Vragen").
const CORRECTIONS_SPEC = { correcties: { kind: "count", max: 10 } } as const;
/** Said once on arrival (`ArrivalNotice`): no link carries them on. */
const ARRIVAL_PARAMS = ["gecorrigeerd", "uitgenodigd"];

/** This same page with one more page of corrections; the other query values stay as they are. */
function moreCorrectionsHref(
  id: string,
  query: Record<string, string | string[] | undefined>,
  next: string | null,
): Route {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first === undefined || key === "correcties" || ARRIVAL_PARAMS.includes(key)) {
      continue;
    }
    params.set(key, first);
  }
  if (next) params.set("correcties", next);
  return `/manage/medewerker/${id}?${params.toString()}` as Route;
}

/** The next 7 days of the plan, with the day overrides and the way to the editor. */
async function EmployeeSchedule({
  schedule,
  employeeId,
  employeeName,
  origin,
  now,
  canPlan,
}: {
  schedule: ReturnType<typeof scheduleFor>;
  employeeId: string;
  /** The overview this page was opened from: the editor carries it along. */
  origin: OverviewState | null;
  employeeName: string;
  now: number;
  /** Else the plan is only shown, with the reason. */
  canPlan: boolean;
}) {
  const scheduleRows = await schedule;
  // The next 7 days, each with its blocks or "Vrij".
  const upcoming = Array.from({ length: SCHEDULE_DAYS_AHEAD + 1 }, (_, offset) => {
    const at = now + offset * DAY_MS;
    const key = brusselsDayKey(at);
    const blocks = scheduleRows.filter(
      (row) => brusselsDayKey(Date.parse(row.start_at)) === key,
    );
    return {
      key,
      label: formatBrusselsShortDate(new Date(at)),
      blocks: blocks.map((row) => ({
        start: formatBrusselsTime(new Date(row.start_at)),
        end: formatBrusselsTime(new Date(row.end_at)),
      })),
      value:
        blocks.length === 0
          ? t("manageEmployee.dayOff")
          : blocks.map((row) => range(row.start_at, row.end_at)).join(", "),
    };
  });
  const plannedMinutes = scheduleRows.reduce(
    (total, row) =>
      total + (Date.parse(row.end_at) - Date.parse(row.start_at)) / 60_000,
    0,
  );
  return (
    <Section
      header={t("manageEmployee.upcomingHeading")}
      footer={[
        scheduleRows.length > 0
          ? t("manageEmployee.scheduleSummaryHours", {
              hours: formatWeeklyHours(plannedMinutes),
            })
          : t("manageEmployee.noSchedule"),
        canPlan ? null : t("manageEmployee.planLocked"),
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {upcoming.map((day) =>
        canPlan ? (
          <DayOverrideSheet
            key={day.key}
            employeeId={employeeId}
            employeeName={employeeName}
            date={day.key}
            label={day.label}
            value={day.value}
            blocks={day.blocks}
            shortNotice={isLeadTimeShort(brusselsDayKey(now), day.key)}
          />
        ) : (
          <Row key={day.key} title={day.label} value={day.value} />
        ),
      )}
      {canPlan ? (
        <Row
          href={scheduleHref(employeeId, origin)}
          icon={CalendarDays}
          title={t("manageEmployee.scheduleEditLink")}
        />
      ) : null}
      <Row
        href={`/manage/medewerker/${employeeId}/rooster/bericht`}
        icon={Printer}
        title={t("scheduleNotice.link")}
      />
    </Section>
  );
}

export default async function ManageEmployeeDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await requireManager();
  await previewHold();
  const { id } = await params;
  const supabase = await createClient();

  const { data: employee, error: employeeError } = await supabase
    .from("employees")
    .select(
      "id, display_name, employee_code, statute, active, user_id, left_at, anonymised_at",
    )
    .eq("organization_id", context.membership.organizationId)
    .eq("id", id)
    .maybeSingle();
  if (employeeError) throw new Error(`employee_unavailable:${employeeError.code}`);
  if (!employee) notFound();

  const isOrgAdmin =
    context.membership.role === "owner" || context.membership.role === "admin";
  const isSelf = context.employeeId === employee.id;

  const now = nowMs();
  const todayKey = brusselsDayKey(now);
  const toKey = brusselsDayKey(now + SCHEDULE_DAYS_AHEAD * DAY_MS);
  const query = await searchParams;
  const { correcties } = parseListParams(CORRECTIONS_SPEC, query);

  // The plan of the next days has its own section: the read starts now but
  // nothing waits for it here; the section streams in under its own Suspense
  // (a failure still reaches the error page from there).
  const schedule = scheduleFor(supabase, {
    employeeId: employee.id,
    from: todayKey,
    to: toKey,
  });
  schedule.catch(() => undefined);

  // Everything about this person that needs only their id and the caller's
  // scope, started together. The events window waits for the retention
  // setting (further down); the module facts wait for the enabled modules.
  const [
    { data: organization, error: organizationError },
    // Owners and admins can read the role (managers cannot, and the database
    // refuses for them anyway): an owner is never offered "Uit dienst".
    { data: targetMembership },
    { data: loadedCorrections, error: correctionsError },
    { count: pendingCount, error: pendingError },
    { data: pinRow, error: pinError },
    { data: openInvitation, error: invitationError },
    appAccess,
    assignmentsResult,
    sitesResult,
    managedByCallerResult,
    enabledModules,
  ] = await Promise.all([
    supabase
      .from("organizations")
      .select("settings")
      .eq("id", context.membership.organizationId)
      .maybeSingle(),
    isOrgAdmin && employee.user_id
      ? supabase
          .from("memberships")
          .select("id, role, status")
          .eq("organization_id", context.membership.organizationId)
          .eq("user_id", employee.user_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    supabase
      .from("correction_requests")
      .select(
        "id, kind, status, origin, requested_by, decided_by, reason, decision_note, created_at",
      )
      .eq("organization_id", context.membership.organizationId)
      .eq("employee_id", employee.id)
      .order("created_at", { ascending: false })
      // The id breaks ties, so "meer tonen" never repeats or skips a row.
      .order("id", { ascending: false })
      .limit(pageLimit(correcties, CORRECTIONS_PAGE)),
    // Counted apart: an open question can be older than the page loaded above,
    // and "Uit dienst" warns about it.
    supabase
      .from("correction_requests")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", context.membership.organizationId)
      .eq("employee_id", employee.id)
      .eq("status", "pending"),
    supabase
      .from("employee_pins")
      .select("set_at")
      .eq("organization_id", context.membership.organizationId)
      .eq("employee_id", employee.id)
      .maybeSingle(),
    // An open invitation (RLS shows the caller the ones in their scope).
    // Someone without a login and without one can be invited for the app; with
    // one, the row says it is waiting.
    supabase
      .from("invitations")
      .select("id")
      .eq("organization_id", context.membership.organizationId)
      .eq("employee_id", employee.id)
      .in("status", ["pending", "linked"])
      .limit(1)
      .maybeSingle(),
    isOrgAdmin
      ? loadAppAccess(supabase, context.membership.organizationId, employee.id)
      : null,
    supabase
      .from("site_assignments")
      .select("site_id")
      .eq("organization_id", context.membership.organizationId)
      .eq("employee_id", employee.id),
    supabase
      .from("sites")
      .select("id, name, active")
      .eq("organization_id", context.membership.organizationId)
      .order("name"),
    // The sites the caller manages ("Gegevens wijzigen" offers only those to a manager).
    isOrgAdmin
      ? Promise.resolve(null)
      : supabase
          .from("site_assignments")
          .select("site_id")
          .eq("organization_id", context.membership.organizationId)
          .eq("membership_id", context.membership.id),
    loadEnabledModules(supabase, context.membership.organizationId),
  ]);
  if (organizationError) {
    throw new Error(`organization_unavailable:${organizationError.code}`);
  }
  if (correctionsError) {
    throw new Error(`correction_requests_unavailable:${correctionsError.code}`);
  }
  if (pendingError) {
    throw new Error(`correction_requests_unavailable:${pendingError.code}`);
  }
  const correctionsShown = CORRECTIONS_PAGE * Number(correcties ?? 1);
  const moreCorrections = loadedCorrections.length > correctionsShown;
  const correctionRows = loadedCorrections.slice(0, correctionsShown);
  if (pinError) throw new Error(`employee_pins_unavailable:${pinError.code}`);
  if (invitationError) {
    throw new Error(`invitations_unavailable:${invitationError.code}`);
  }
  if (managedByCallerResult?.error) {
    throw new Error(`managed_sites_unavailable:${managedByCallerResult.error.code}`);
  }
  const canOffboard = !isSelf && targetMembership?.role !== "owner";
  // Someone who left: hours up to the last working day stay correctable for
  // 30 days (the database enforces the window and the date).
  const graceEnd = leaverGraceEnd(
    employee.left_at,
    employee.anonymised_at,
    brusselsDayKey(nowMs()),
  );
  // Only a button: the database enforces who may correct whom.
  const canCorrect = mayCorrect(
    { role: context.membership.role, employeeId: context.employeeId },
    {
      employeeId: employee.id,
      userId: employee.user_id,
      role: isRole(targetMembership?.role) ? targetMembership.role : undefined,
      inactive:
        employee.anonymised_at !== null ||
        (employee.left_at !== null && graceEnd === null),
    },
  );
  const canPlan = mayPlan(
    { role: context.membership.role, employeeId: context.employeeId },
    {
      employeeId: employee.id,
      userId: employee.user_id,
      role: isRole(targetMembership?.role) ? targetMembership.role : undefined,
    },
  );
  const justCorrected = correctedEmployeeId(query.gecorrigeerd) === employee.id;
  const justInvited = Number(query.uitgenodigd) > 0;
  // The overview this page was opened from, with its filters, so "back" and
  // the corrections lead there again.
  const origin = parseEmployeeReturn(query);
  const backTarget = employeeBackTarget(origin);

  const retentionYears = effectiveRetentionYears(organization?.settings);
  // The oldest day a manager's correction is still accepted (the picker's days).
  const oldestCorrectableDay = addDays(
    todayKey,
    -(correctionWindowDays(organization?.settings) - 1),
  );
  // The 14 days shown: ending today, or on `?tot=` further back (never past retention).
  const endKey = resolvePageEnd(query.tot, todayKey, retentionYears);
  const range14 = pageRange(endKey);
  const pages = adjacentPages(endKey, todayKey, retentionYears);
  const onLatestPage = endKey === todayKey;
  // A correction made from here comes back to the same 14 days.
  const toHere = {
    returnTo: "medewerker",
    origin,
    tot: onLatestPage ? null : endKey,
  } as const;
  const windowStart = brusselsLocalToInstant(range14.from, "00:00").getTime();
  const windowEnd = brusselsLocalToInstant(addDays(endKey, 1), "00:00").getTime();

  const isManagerTarget =
    isOrgAdmin &&
    !isSelf &&
    targetMembership?.status === "active" &&
    targetMembership.role === "manager" &&
    employee.active &&
    !employee.left_at &&
    !employee.anonymised_at;
  // Brussels day keys bound the window (gte/lt on their midnights); a day on
  // either side catches a night shift's other half.
  const windowQuery = supabase
    .from("clock_events")
    .select(CLOCK_EVENT_COLUMNS)
    .eq("organization_id", context.membership.organizationId)
    .eq("employee_id", employee.id)
    .gte("occurred_at", new Date(windowStart - FETCH_BUFFER_MS).toISOString());

  // Who asked and who decided: user ids, shown by name when that user is also
  // an employee here (one query for all rows).
  const actorIds = [
    ...new Set(
      correctionRows.flatMap((row) =>
        row.decided_by ? [row.requested_by, row.decided_by] : [row.requested_by],
      ),
    ),
  ];
  // A shift still open in the last 14 days: where "Uit dienst" sends the
  // manager to close it, whichever page is shown. On the latest page the
  // window itself covers it.
  const [
    { data: windowRows, error: eventsError },
    recent,
    { data: actorRows, error: actorsError },
    managedTargetResult,
  ] = await Promise.all([
    onLatestPage
      ? windowQuery.order("occurred_at")
      : windowQuery
          .lt("occurred_at", new Date(windowEnd + FETCH_BUFFER_MS).toISOString())
          .order("occurred_at"),
    onLatestPage
      ? Promise.resolve(null)
      : supabase
          .from("clock_events")
          .select(CLOCK_EVENT_COLUMNS)
          .eq("organization_id", context.membership.organizationId)
          .eq("employee_id", employee.id)
          .gte("occurred_at", new Date(now - WINDOW_MS - FETCH_BUFFER_MS).toISOString())
          .order("occurred_at"),
    actorIds.length === 0
      ? Promise.resolve({ data: [], error: null })
      : supabase
          .from("employees")
          .select("user_id, display_name")
          .eq("organization_id", context.membership.organizationId)
          .in("user_id", actorIds),
    // The sites this manager manages (shown to owners and admins).
    isManagerTarget && targetMembership
      ? supabase
          .from("site_assignments")
          .select("site_id")
          .eq("organization_id", context.membership.organizationId)
          .eq("membership_id", targetMembership.id)
      : Promise.resolve(null),
  ]);
  if (managedTargetResult?.error) {
    throw new Error(`managed_sites_unavailable:${managedTargetResult.error.code}`);
  }
  if (eventsError) throw new Error(`clock_events_unavailable:${eventsError.code}`);
  if (recent?.error) throw new Error(`clock_events_unavailable:${recent.error.code}`);
  if (actorsError) throw new Error(`employees_unavailable:${actorsError.code}`);

  // An older page ends in the past: a shift of it can have stopped after that.
  const windowEvents = windowRows.map(clockEventFromRow);
  const readUntil = windowEnd + FETCH_BUFFER_MS;
  const openSince =
    !onLatestPage && readUntil < now ? openAtEnd(windowEvents, windowEnd) : null;
  const laterRows =
    openSince === null
      ? []
      : await readToStop(
          windowEvents,
          openSince,
          clockEventFromRow,
          async (offset, size) => {
            const later = await supabase
              .from("clock_events")
              .select(CLOCK_EVENT_COLUMNS)
              .eq("organization_id", context.membership.organizationId)
              .eq("employee_id", employee.id)
              .gte("occurred_at", new Date(readUntil).toISOString())
              .order("occurred_at")
              .order("id")
              .range(offset, offset + size - 1);
            if (later.error) {
              throw new Error(`clock_events_unavailable:${later.error.code}`);
            }
            return later.data;
          },
        );
  const shifts = deriveShifts(
    effectiveEvents([...windowEvents, ...laterRows.map(clockEventFromRow)]),
  )
    .filter((shift) => shift.start >= windowStart && shift.start < windowEnd)
    .sort((a, b) => b.start - a.start);
  let openShift = shifts.find((shift) => shift.open);
  if (recent) {
    openShift = deriveShifts(effectiveEvents(recent.data.map(clockEventFromRow))).find(
      (shift) => shift.open && shift.start >= now - WINDOW_MS,
    );
  }
  const actorNames = new Map(
    (actorRows ?? []).flatMap((row) =>
      row.user_id === null ? [] : [[row.user_id, row.display_name] as const],
    ),
  );

  const canInviteToApp =
    employee.user_id === null &&
    openInvitation === null &&
    employee.active &&
    !employee.left_at &&
    !employee.anonymised_at;

  // The header is a nicety: unreadable sites leave the names out.
  const assigned = new Set((assignmentsResult.data ?? []).map((row) => row.site_id));
  const siteNames = (sitesResult.data ?? [])
    .filter((site) => assigned.has(site.id))
    .map((site) => site.name);

  // "Gegevens wijzigen" offers the active sites; a manager only those they manage
  // (the database checks it again).
  const activeSites = (sitesResult.data ?? []).filter((site) => site.active);
  const editableSites = managedByCallerResult
    ? activeSites.filter((site) =>
        managedByCallerResult.data.some((row) => row.site_id === site.id),
      )
    : activeSites;

  // "Rol" and "Beheert locaties": owner/admin only, for someone with an active
  // login who has not left. Only buttons: the database enforces the hierarchy.
  const roleChoices =
    isOrgAdmin &&
    targetMembership?.status === "active" &&
    employee.active &&
    !employee.left_at &&
    !employee.anonymised_at
      ? assignableRolesFor(context.membership.role, targetMembership.role, isSelf)
      : [];
  const managedSiteIds = (managedTargetResult?.data ?? []).map((row) => row.site_id);
  const managedSiteNames = (sitesResult.data ?? [])
    .filter((site) => managedSiteIds.includes(site.id))
    .map((site) => site.name);

  const header = [
    employee.employee_code ?? t("manageEmployee.noCode"),
    t(STATUTE_LABEL_KEY[employee.statute] ?? "manageTeam.statuteOther"),
    siteNames.join(", "),
  ]
    .filter(Boolean)
    .join(" · ");

  // Modules (ADR 008): only the enabled ones that apply to this statute.
  const applicable = modulesFor(enabledModules, employee.statute);
  const [facts, moduleData] =
    applicable.length === 0
      ? [null, new Map<ModuleId, unknown>()]
      : await Promise.all([
          loadYearFacts(supabase, context.membership.organizationId, employee.id, now),
          loadModuleData(supabase, employee.id),
        ]);
  const moduleSections = facts
    ? applicable.map(({ module, config }) => ({
        module,
        data: moduleData.get(module.id) ?? null,
        view: viewModule(module, {
          ...facts,
          config,
          data: moduleData.get(module.id) ?? null,
          audience: "manager",
        }),
      }))
    : [];

  const leftDate = employee.left_at
    ? formatBrusselsDate(new Date(`${employee.left_at}T12:00:00Z`))
    : null;

  return (
    <PageContent>
      <NavBar
        title={employee.display_name}
        subtitle={
          <span className="flex flex-col gap-1.5">
            <span>{header}</span>
            {leftDate ? (
              <StatusLine size="sm" tone="off" label={t("manageEmployee.statusLeft")} />
            ) : (
              <StatusLine
                size="sm"
                tone="working"
                label={t("manageEmployee.statusInService")}
              />
            )}
          </span>
        }
        back={{
          href: backTarget.href,
          label: t(backTarget.label),
        }}
      />
      {/* Two columns from 1280px: hours and plan right, facts and actions left.
          On a phone the hours come first. */}
      {justInvited ? (
        <ArrivalNotice
          param="uitgenodigd"
          className="px-gutter pb-5 md:px-gutter-desktop"
        >
          {t("manageTeam.invited")}
        </ArrivalNotice>
      ) : null}
      {justCorrected ? (
        <ArrivalNotice
          param="gecorrigeerd"
          className="px-gutter pb-5 md:px-gutter-desktop"
        >
          {t("manageCorrection.saved", { name: employee.display_name })}
        </ArrivalNotice>
      ) : null}
      <div className="grid gap-7 px-gutter pb-10 md:px-gutter-desktop xl:grid-cols-2 xl:items-start">
        <div className="order-1 flex flex-col gap-7 xl:order-2">
          <section className="flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 pb-2">
              <h2 className="px-1 text-footnote font-bold text-ink-2">
                {t(
                  onLatestPage
                    ? "manageEmployee.shiftsHeading"
                    : "manageEmployee.olderShiftsHeading",
                )}
              </h2>
              <WeekPager
                period="fortnight"
                compact
                label={dayRangeLabel(range14.from, range14.to, todayKey)}
                previousHref={
                  pages.older
                    ? employeeHref(employee.id, origin, { tot: pages.older })
                    : null
                }
                nextHref={
                  pages.newer === null
                    ? null
                    : pages.newer === todayKey
                      ? employeeHref(employee.id, origin)
                      : employeeHref(employee.id, origin, { tot: pages.newer })
                }
                currentHref={onLatestPage ? null : employeeHref(employee.id, origin)}
              />
            </div>
            <Section>
              {shifts.length === 0 ? (
                <ListItem className="text-body text-ink-2">
                  {t("manageEmployee.noShifts")}
                </ListItem>
              ) : (
                shifts.map((shift) => {
                  const row = formatShiftRow(shift, now);
                  const dayKey = brusselsDayKey(shift.start);
                  // Days the correction window no longer reaches stay visible, marked.
                  const adjustable =
                    canCorrect &&
                    isCorrectableDay(
                      dayKey,
                      todayKey,
                      oldestCorrectableDay,
                      employee.left_at,
                    );
                  const notes = [
                    row.offlineSkew
                      ? t("offline.skewLabel", { value: row.offlineSkew })
                      : null,
                    canCorrect && !adjustable ? t("manageWeek.pageLocked") : null,
                  ].filter((note): note is string => note !== null);
                  return (
                    <Row
                      key={shift.start}
                      title={row.date}
                      subtitle={
                        <ShiftTags
                          range={row.range}
                          edited={row.edited}
                          offline={row.offline}
                          home={shift.workLocation === "home"}
                          extra={notes.length > 0 ? notes.join(" · ") : null}
                        />
                      }
                      value={row.net}
                      accessory={
                        adjustable ? (
                          <Link
                            href={
                              correctionHref(employee.id, {
                                date: dayKey,
                                ...toHere,
                              }) as Route
                            }
                            aria-label={t("manageEmployee.adjustShiftFor", {
                              date: row.date,
                            })}
                            className={buttonClassName("secondary", "sm")}
                          >
                            {t("manageEmployee.adjustShift")}
                          </Link>
                        ) : undefined
                      }
                    />
                  );
                })
              )}
              {canCorrect ? (
                <Row
                  href={correctionHref(employee.id, toHere)}
                  icon={PencilLine}
                  title={t("manageEmployee.addCorrection")}
                  subtitle={
                    graceEnd !== null
                      ? t("manageEmployee.graceUntil", {
                          endDate: formatBrusselsDate(
                            new Date(`${graceEnd}T12:00:00Z`),
                          ),
                        })
                      : undefined
                  }
                />
              ) : null}
            </Section>
          </section>

          {correctionRows.length > 0 ? (
            <Section header={t("manageEmployee.correctionsHeading")}>
              {correctionRows.map((row) => {
                const byManager = row.origin === "manager";
                const decided =
                  row.status === "approved" || row.status === "rejected"
                    ? row.status
                    : "pending";
                // Who changed it or decided: a manager's own correction is
                // "Aangepast door ...", not an approved request.
                const who = actorLine({
                  origin: byManager ? "manager" : "employee",
                  status: decided,
                  employeeName: employee.display_name,
                  requestedByName: resolveActorName(actorNames, row.requested_by),
                  decidedByName:
                    row.decided_by && decided !== "pending"
                      ? resolveActorName(actorNames, row.decided_by)
                      : null,
                });
                return (
                  <Row
                    key={row.id}
                    title={formatBrusselsDate(new Date(row.created_at))}
                    subtitle={
                      [
                        who,
                        row.reason,
                        row.decision_note
                          ? t("questions.managerNote", { note: row.decision_note })
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ") || undefined
                    }
                    value={
                      byManager
                        ? t("manageWeek.changedValue")
                        : t(STATUS_LABEL_KEY[row.status] ?? "questions.statusPending")
                    }
                  />
                );
              })}
            </Section>
          ) : null}
          {moreCorrections && nextCount(correcties, 10) ? (
            <Link
              href={moreCorrectionsHref(employee.id, query, nextCount(correcties, 10))}
              replace
              scroll={false}
              className={buttonClassName("secondary", "md")}
            >
              {t("list.more")}
            </Link>
          ) : null}

          <PartBoundary>
            <Suspense
              fallback={
                <SkeletonRegion>
                  <SkeletonList rows={8} header value />
                </SkeletonRegion>
              }
            >
              <EmployeeSchedule
                schedule={schedule}
                employeeId={employee.id}
                employeeName={employee.display_name}
                origin={origin}
                now={now}
                canPlan={canPlan}
              />
            </Suspense>
          </PartBoundary>
        </div>
        <div className="order-2 flex flex-col gap-7 xl:order-1">
          {moduleSections.map(({ module, data, view }) => (
            <ModuleSection key={module.id} view={view}>
              {/* No children at all without fields: an empty group is not shown. */}
              {module.fields.length > 0 ? (
                <>
                  {module.fields.map((field) => {
                    const value = fieldValue(field, data);
                    // The value under the name: both can be long on a phone.
                    return (
                      <Row
                        key={field.key}
                        title={t(field.label)}
                        subtitle={
                          value === null ? t("modules.fieldNotSet") : renderValue(value)
                        }
                      />
                    );
                  })}
                  {employee.anonymised_at ? null : !canPlan ? (
                    <ListItem className="text-body text-ink-2">
                      {t("modules.fieldsLocked")}
                    </ListItem>
                  ) : (
                    <ModuleFieldsSheet
                      moduleId={module.id}
                      moduleLabel={view.label}
                      employeeName={employee.display_name}
                      fields={module.fields}
                      initial={fieldsToForm(module, data)}
                      action={setModuleFieldsAction.bind(null, employee.id, module.id)}
                    />
                  )}
                </>
              ) : undefined}
            </ModuleSection>
          ))}

          {roleChoices.length === 0 && targetMembership && !employee.anonymised_at ? (
            // Owners, yourself and (for an admin) other admins: shown, not editable.
            <Section>
              <Row
                icon={UserRoundCog}
                title={t("manageEmployee.roleRow")}
                subtitle={t("manageEmployee.roleReadOnlyHint")}
                value={t(
                  ROLE_LABEL_KEY[targetMembership.role] ?? "manageTeam.roleEmployee",
                )}
              />
            </Section>
          ) : null}

          {roleChoices.length > 0 && targetMembership ? (
            <Section>
              <RoleSheet
                employeeName={employee.display_name}
                current={targetMembership.role}
                currentLabel={t(
                  ROLE_LABEL_KEY[targetMembership.role] ?? "manageTeam.roleEmployee",
                )}
                choices={roleChoices.map((role) => ({
                  value: role,
                  label: t(ROLE_LABEL_KEY[role]!),
                }))}
                action={changeMemberRoleAction.bind(null, employee.id)}
              />
              {isManagerTarget ? (
                <ManagedSitesSheet
                  employeeName={employee.display_name}
                  sites={activeSites.map((site) => ({ id: site.id, name: site.name }))}
                  initialSiteIds={managedSiteIds.filter((id) =>
                    activeSites.some((site) => site.id === id),
                  )}
                  currentLabel={
                    managedSiteNames.length > 0
                      ? managedSiteNames.join(", ")
                      : t("manageEmployee.managedSitesNone")
                  }
                  action={setManagerSitesAction.bind(null, employee.id)}
                />
              ) : null}
            </Section>
          ) : null}

          {employee.anonymised_at || leftDate ? null : (
            <EmployeeEdit
              employeeName={employee.display_name}
              initial={{
                displayName: employee.display_name,
                employeeCode: employee.employee_code ?? "",
                siteIds: editableSites
                  .filter((site) => assigned.has(site.id))
                  .map((site) => site.id),
              }}
              sites={editableSites.map((site) => ({ id: site.id, name: site.name }))}
              action={updateEmployeeAction.bind(null, employee.id)}
            />
          )}

          {employee.anonymised_at || leftDate || !employee.active ? null : (
            <EmployeeStatute
              employeeName={employee.display_name}
              current={employee.statute}
              currentLabel={t(
                STATUTE_LABEL_KEY[employee.statute] ?? "manageTeam.statuteOther",
              )}
              action={setStatuteAction.bind(null, employee.id)}
            />
          )}

          {canInviteToApp ? (
            <InviteExisting
              employeeName={employee.display_name}
              canInvitePrivilegedRoles={isOrgAdmin}
              canInviteAdmins={context.membership.role === "owner"}
              action={inviteExistingEmployeeAction.bind(
                null,
                employee.id,
                returnQuery(toHere),
              )}
            />
          ) : openInvitation && employee.active && !leftDate ? (
            <Section footer={t("manageEmployee.inviteOpenHint")}>
              <Row
                href="/manage/team?toon=uitgenodigd"
                icon={Mail}
                title={t("manageEmployee.inviteOpenRow")}
                value={t("manageEmployee.inviteOpenValue")}
              />
            </Section>
          ) : null}

          {appAccess ? (
            <Section>
              <Row
                icon={Mail}
                title={t("manageEmployee.appAccessRow")}
                subtitle={
                  appAccess.by
                    ? t("manageEmployee.appAccessBy", {
                        name: appAccess.by,
                        date: appAccess.date,
                      })
                    : t("manageEmployee.appAccessOn", { date: appAccess.date })
                }
              />
            </Section>
          ) : null}

          {employee.anonymised_at ? null : (
            <PinSection
              employeeName={employee.display_name}
              stateLabel={pinRow ? t("kiosk.pinStateSet") : t("kiosk.pinStateNotSet")}
              footer={
                pinRow
                  ? t("kiosk.managerPinSetAt", {
                      date: formatBrusselsDate(new Date(pinRow.set_at)),
                    })
                  : t("kiosk.managerPinNone")
              }
              action={setEmployeePinAction.bind(null, employee.id)}
            />
          )}

          {isOrgAdmin ? (
            <Section footer={t("manageEmployee.subjectExportIntro")}>
              <Row
                href={`/manage/medewerker/${employee.id}/inzage`}
                download
                icon={Download}
                title={t("manageEmployee.subjectExportLink")}
                subtitle={t("manageEmployee.subjectExportFormat")}
              />
            </Section>
          ) : null}

          {employee.user_id && !leftDate ? (
            <SignOutSection
              employeeId={employee.id}
              employeeName={employee.display_name}
              action={signOutEverywhereAction}
            />
          ) : null}

          {employee.anonymised_at ? (
            <p className="px-4 text-subhead text-ink-2">
              {t("manageEmployee.anonymised")}
            </p>
          ) : leftDate ? (
            <ReinstateSection
              employeeName={employee.display_name}
              hasLogin={employee.user_id !== null}
              footer={
                <span className="flex flex-col gap-1">
                  <span>{t("manageEmployee.leftSince", { date: leftDate })}</span>
                  <span>{t("manageEmployee.reinstateNote")}</span>
                  <span>{t("manageEmployee.reinstateScheduleNote")}</span>
                </span>
              }
              action={reinstateEmployeeAction.bind(null, employee.id)}
            />
          ) : (
            <OffboardSection
              employeeName={employee.display_name}
              footer={t("manageEmployee.inService", { name: employee.display_name })}
              canOffboard={canOffboard}
              openShiftHref={
                canCorrect
                  ? correctionHref(
                      employee.id,
                      openShift
                        ? {
                            date: brusselsDayKey(openShift.start),
                            forgotClockOut: true,
                            ...toHere,
                          }
                        : toHere,
                    )
                  : null
              }
              lines={offboardConfirmLines({
                name: employee.display_name,
                organizationName: context.membership.organizationName,
                pendingRequests: pendingCount ?? 0,
                // Only invited so far: no login of theirs ends, the invitation does.
                hasLogin:
                  employee.user_id !== null && targetMembership?.status !== "invited",
                hasOpenInvitation:
                  openInvitation !== null || targetMembership?.status === "invited",
                hasPin: pinRow !== null,
                retentionYears: effectiveRetentionYears(organization?.settings),
              })}
              action={offboardEmployeeAction.bind(null, employee.id)}
            />
          )}
        </div>
      </div>
    </PageContent>
  );
}
