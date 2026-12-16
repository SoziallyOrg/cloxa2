import Link from "next/link";
import { notFound } from "next/navigation";
import { MapPin, ShieldAlert } from "lucide-react";
import { z } from "zod";

import { scheduleFor } from "@cloxa/db";
import { brusselsDayKey, deriveShifts, effectiveEvents } from "@cloxa/domain";
import {
  brusselsLocalToInstant,
  formatBrusselsDate,
  formatBrusselsTime,
  t,
} from "@cloxa/i18n";

import { CorrectionForm } from "@/components/employee/CorrectionForm";
import { Notice } from "@/components/ui/Notice";
import { EmptyState } from "@/components/ui/EmptyState";
import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import { requireManager } from "@/lib/auth/context";
import { nowMs } from "@/lib/clock/now";
import { addDays, correctionDays } from "@/lib/corrections/days";
import { loadCorrectionWindowDays } from "@/lib/corrections/window";
import type { CorrectionFormState } from "@/lib/corrections/form";
import {
  leaverGraceEnd,
  loadTargetRoles,
  mayCorrect,
} from "@/lib/manage/correct-access";
import {
  defaultSiteId,
  employeeHref,
  parseCorrectionPrefill,
  vandaagHref,
  weekHref,
} from "@/lib/manage/correction-link";
import { earliestTargetMs } from "@/lib/manage/request-batch";
import { mondayOf, weekParam } from "@/lib/manage/week";
import { CLOCK_EVENT_COLUMNS, clockEventFromRow } from "@/lib/modules/events";
import { previewHold } from "@/lib/preview";
import { plannedEndForOpenShift } from "@/lib/schedule/open-shift";
import { createClient } from "@/lib/supabase/server";

import { managerCorrectAction } from "../actions";

const DAY_MS = 24 * 3600 * 1000;

/**
 * The employee's own pending request about `date`, if any. Best-effort: the
 * notice is a courtesy, so a failed read must never take the wizard down.
 */
async function pendingRequestIdForDay(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  employeeId: string,
  date: string,
): Promise<string | null> {
  const { data: rows, error } = await supabase
    .from("correction_requests")
    .select("id, kind, target_event_ids, proposed, created_at")
    .eq("organization_id", organizationId)
    .eq("employee_id", employeeId)
    .eq("status", "pending")
    .limit(50);
  if (error || !rows || rows.length === 0) return null;
  const targetIds = [...new Set(rows.flatMap((row) => row.target_event_ids))];
  const targetTimes = new Map<string, string>();
  if (targetIds.length > 0) {
    const { data: targets } = await supabase
      .from("clock_events")
      .select("id, occurred_at")
      .eq("organization_id", organizationId)
      .in("id", targetIds);
    for (const row of targets ?? []) targetTimes.set(row.id, row.occurred_at);
  }
  for (const row of rows) {
    const proposed = (row.proposed ?? {}) as { events?: { occurred_at?: string }[] };
    const anchor =
      row.kind === "add"
        ? proposed.events?.[0]?.occurred_at
          ? Date.parse(proposed.events[0].occurred_at)
          : null
        : earliestTargetMs(row.target_event_ids, targetTimes);
    if (brusselsDayKey(anchor ?? Date.parse(row.created_at)) === date) return row.id;
  }
  return null;
}

/** A manager corrects an employee's hours: the 3-step wizard, reason required. */
export default async function ManagerCorrectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await requireManager();
  await previewHold();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const now = nowMs();
  const today = brusselsDayKey(now);
  const supabase = await createClient();
  const windowDays = await loadCorrectionWindowDays(
    supabase,
    context.membership.organizationId,
  );
  // A link can only point at the correction window (the database refuses older anyway).
  const prefill = parseCorrectionPrefill(await searchParams, {
    earliest: addDays(today, -windowDays),
    latest: today,
  });

  const { data: employee, error: employeeError } = await supabase
    .from("employees")
    .select("id, display_name, user_id, left_at, anonymised_at")
    .eq("organization_id", context.membership.organizationId)
    .eq("id", id)
    .maybeSingle();
  if (employeeError) throw new Error(`employee_unavailable:${employeeError.code}`);
  if (!employee) notFound();

  const back =
    prefill.returnTo === "vandaag"
      ? { href: vandaagHref(prefill.site), label: t("manageToday.heading") }
      : prefill.returnTo === "week"
        ? {
            // Back to the week of the day being fixed.
            href: weekHref(
              prefill.week ?? (prefill.date ? weekParam(mondayOf(prefill.date)) : null),
              prefill.site,
            ),
            label: t("manageWeek.heading"),
          }
        : {
            href: employeeHref(employee.id, prefill.origin),
            label: employee.display_name,
          };
  const title = t("manageCorrection.title", { name: employee.display_name });

  // A leaver stays correctable for 30 days, for hours up to left_at only.
  const graceEnd = leaverGraceEnd(employee.left_at, employee.anonymised_at, today);
  const inactive =
    employee.anonymised_at !== null || (employee.left_at !== null && graceEnd === null);
  const roles = await loadTargetRoles(
    supabase,
    context.membership.role,
    context.membership.organizationId,
    employee.user_id ? [employee.user_id] : [],
  );
  const allowed = mayCorrect(
    { role: context.membership.role, employeeId: context.employeeId },
    {
      employeeId: employee.id,
      userId: employee.user_id,
      role: employee.user_id ? roles.get(employee.user_id) : undefined,
      inactive,
    },
  );
  if (!allowed) {
    return (
      <PageContent>
        <NavBar title={title} back={back} />
        <EmptyState
          icon={ShieldAlert}
          title={t("manageCorrection.notAllowedTitle")}
          body={
            inactive
              ? t("manageCorrection.inactiveBody")
              : t("manageCorrection.notAllowedBody")
          }
        />
      </PageContent>
    );
  }

  const { data: assignments, error: assignmentsError } = await supabase
    .from("site_assignments")
    .select("site_id")
    .eq("organization_id", context.membership.organizationId)
    .eq("employee_id", employee.id);
  if (assignmentsError) {
    throw new Error(`site_assignments_unavailable:${assignmentsError.code}`);
  }
  const siteIds = assignments.map((row) => row.site_id);
  const { data: siteRows, error: sitesError } =
    siteIds.length === 0
      ? { data: [], error: null }
      : await supabase
          .from("sites")
          .select("id, name")
          .eq("organization_id", context.membership.organizationId)
          .in("id", siteIds)
          .eq("active", true)
          .order("name");
  if (sitesError) throw new Error(`sites_unavailable:${sitesError.code}`);
  if (siteRows.length === 0) {
    return (
      <PageContent>
        <NavBar title={title} back={back} />
        <EmptyState
          icon={MapPin}
          title={t("manageCorrection.noSitesTitle")}
          body={t("manageCorrection.noSitesBody")}
        />
      </PageContent>
    );
  }

  // Registrations from a day before the oldest listed day (so a shift that
  // started the evening before still derives) up to now. The employee's rows
  // are readable through the manager's RLS scope.
  const oldestDay = [addDays(brusselsDayKey(now), -(windowDays - 1)), prefill.date]
    .filter((day): day is string => day !== null)
    .sort()[0]!;
  const { data: eventRows, error: eventsError } = await supabase
    .from("clock_events")
    .select(CLOCK_EVENT_COLUMNS)
    .eq("organization_id", context.membership.organizationId)
    .eq("employee_id", employee.id)
    .gte(
      "occurred_at",
      brusselsLocalToInstant(addDays(oldestDay, -1), "00:00").toISOString(),
    )
    .lt("occurred_at", new Date(now + DAY_MS).toISOString())
    .order("occurred_at");
  if (eventsError) throw new Error(`clock_events_unavailable:${eventsError.code}`);
  const effective = effectiveEvents(eventRows.map(clockEventFromRow));

  // A forgotten clock-out: start at the time, with the planned end proposed
  // when the schedule has one (and it is not in the future).
  let date = prefill.date;
  let initial: Partial<CorrectionFormState> = {};
  if (prefill.forgotClockOut && date !== null) {
    let time = "";
    const open =
      deriveShifts(effective).find(
        (shift) => shift.open && brusselsDayKey(shift.start) === date,
      ) ?? null;
    if (open) {
      const blocks = (
        await scheduleFor(supabase, {
          employeeId: employee.id,
          from: addDays(date, -1),
          to: addDays(date, 1),
        })
      ).map((row) => ({
        start: Date.parse(row.start_at),
        end: Date.parse(row.end_at),
      }));
      const plannedEnd = plannedEndForOpenShift(open.start, blocks);
      if (plannedEnd !== null && plannedEnd <= now) {
        date = brusselsDayKey(plannedEnd);
        time = formatBrusselsTime(new Date(plannedEnd));
      }
    }
    initial = { step: 2, kind: "add", eventType: "clock_out", date, time };
  }

  const days = correctionDays({
    events: effective,
    now,
    preselected: date,
    windowDays,
  }).filter((day) => employee.left_at === null || day.key <= employee.left_at);
  // A leaver with no day left to pick (everything older than the window).
  if (employee.left_at !== null && days.length === 0) {
    return (
      <PageContent>
        <NavBar title={title} back={back} />
        <EmptyState
          icon={ShieldAlert}
          title={t("manageCorrection.notAllowedTitle")}
          body={t("manageCorrection.inactiveBody")}
        />
      </PageContent>
    );
  }
  const siteId = defaultSiteId(effective, siteRows, brusselsDayKey, prefill.date);

  // The employee may already have asked about this day: say so before the
  // manager fixes it too (their request would then no longer fit).
  const alreadyAskedId =
    date === null
      ? null
      : await pendingRequestIdForDay(
          supabase,
          context.membership.organizationId,
          employee.id,
          date,
        );

  return (
    <CorrectionForm
      notice={
        graceEnd !== null || alreadyAskedId ? (
          <div className="flex flex-col gap-3">
            {graceEnd !== null && employee.left_at !== null ? (
              <Notice tone="info" autoFocus={false}>
                {t("manageCorrection.graceNotice", {
                  name: employee.display_name,
                  lastDay: formatBrusselsDate(
                    new Date(`${employee.left_at}T12:00:00Z`),
                  ),
                  endDate: formatBrusselsDate(new Date(`${graceEnd}T12:00:00Z`)),
                })}
              </Notice>
            ) : null}
            {alreadyAskedId ? (
              <Notice
                tone="info"
                autoFocus={false}
                action={
                  <Link
                    href={`/manage/vragen?vraag=${alreadyAskedId}#vraag-${alreadyAskedId}`}
                    className="focus-ring inline-flex min-h-touch-target items-center rounded-control font-semibold text-forest underline"
                  >
                    {t("manageCorrection.pendingRequestLink")}
                  </Link>
                }
              >
                {t("manageCorrection.pendingRequestNotice", {
                  name: employee.display_name,
                })}
              </Notice>
            ) : null}
          </div>
        ) : null
      }
      siteId={siteId ?? siteRows[0]!.id}
      manager={{ employeeName: employee.display_name, sites: siteRows }}
      initial={initial}
      days={days}
      preselectedDate={date}
      back={back}
      submitAction={managerCorrectAction.bind(null, employee.id, prefill.returnTo, {
        week: prefill.week,
        site: prefill.site,
        from: prefill.origin.from,
        team: prefill.origin.team,
      })}
    />
  );
}
