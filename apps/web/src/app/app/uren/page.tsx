import { Suspense } from "react";

import { CalendarDays } from "lucide-react";

import { scheduleFor } from "@cloxa/db";
import { brusselsDayKey, deriveShifts, effectiveEvents } from "@cloxa/domain";
import { brusselsLocalToInstant, t } from "@cloxa/i18n";
import { modulesFor } from "@cloxa/modules";

import { formatBarTime } from "@/components/clock/clock-bar";
import { HoursList } from "@/components/employee/HoursList";
import {
  buildHoursWeek,
  groupManagerCorrections,
  parseWeekParam,
} from "@/components/employee/hours-week";
import { ScheduleBlocksList } from "@/components/employee/ScheduleBlocksList";
import { SelfExportLink } from "@/components/exports/SelfExportLink";
import { ModuleSection } from "@/components/modules/ModuleSection";
import { EmptyState } from "@/components/ui/EmptyState";
import { List } from "@/components/ui/List";
import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import { WeekPager } from "@/components/ui/WeekPager";
import { requireEmployeeArea } from "@/lib/auth/context";
import { previewHold } from "@/lib/preview";
import { clockEventFromRow } from "@/lib/modules/events";
import { loadEnabledModules, loadModuleData, loadYearFacts } from "@/lib/modules/load";
import { viewModule } from "@/lib/modules/message";
import { nowMs } from "@/lib/clock/now";
import { addDays } from "@/lib/corrections/days";
import {
  mondayOfWeek,
  nextWeekRange,
  thisWeekRange,
  weekRangeLabel,
} from "@/lib/schedule/week-range";
import { createClient } from "@/lib/supabase/server";

type EmployeeArea = Awaited<ReturnType<typeof requireEmployeeArea>>;

/** The employee's module counters and hints, or none when no module applies. */
async function moduleViews(
  context: EmployeeArea,
  supabase: Awaited<ReturnType<typeof createClient>>,
  now: number,
  show: boolean,
) {
  if (!show) return [];
  const [enabled, employee] = await Promise.all([
    loadEnabledModules(supabase, context.membership.organizationId),
    supabase
      .from("employees")
      .select("statute")
      .eq("id", context.employeeId)
      .maybeSingle(),
  ]);
  if (employee.error) throw new Error(`employee_unavailable:${employee.error.code}`);
  const applicable = modulesFor(enabled, employee.data?.statute ?? "other");
  if (applicable.length === 0) return [];
  const [facts, data] = await Promise.all([
    loadYearFacts(supabase, context.employeeId, now),
    loadModuleData(supabase, context.employeeId),
  ]);
  return applicable.map(({ module, config }) =>
    viewModule(module, {
      ...facts,
      config,
      data: data.get(module.id) ?? null,
      audience: "employee",
    }),
  );
}

type ModuleViews = Awaited<ReturnType<typeof moduleViews>>;

/**
 * The module counters, streamed in after the week: they wait on their own
 * reads (started with the page's, so nothing runs later than before) and no
 * module applies to most people, so there is no placeholder to flash.
 */
async function ModuleSections({ views }: { views: Promise<ModuleViews> }) {
  return (await views).map((view) => <ModuleSection key={view.id} view={view} />);
}

export default async function HoursPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await requireEmployeeArea();
  await previewHold();
  const now = nowMs();
  const params = await searchParams;
  const weekRaw = Array.isArray(params.week) ? params.week[0] : params.week;

  const todayKey = brusselsDayKey(now);
  const currentMonday = mondayOfWeek(todayKey);
  const mondayKey = parseWeekParam(weekRaw, currentMonday);
  const isCurrent = mondayKey === currentMonday;

  const supabase = await createClient();
  const thisWeek = thisWeekRange(todayKey);
  const nextWeek = nextWeekRange(todayKey);
  const viewedTo = addDays(mondayKey, 6);
  // Events, module counters (ADR 008, current week only) and the plan are
  // independent: one round of reads. The counters are not awaited here: they
  // stream in under their own Suspense (a failure still reaches the error
  // page from there).
  const modules = moduleViews(context, supabase, now, isCurrent);
  modules.catch(() => undefined);
  const [{ data: eventRows, error }, scheduleRows] = await Promise.all([
    // A day's buffer on both sides: a night shift from the Sunday before still
    // derives right, and a Sunday-night shift keeps its Monday clock-out.
    supabase
      .from("clock_events")
      .select(
        "id, type, occurred_at, employee_id, site_id, source, supersedes_event_id, correction_id, offline, work_location, server_at, client_captured_at",
      )
      .eq("employee_id", context.employeeId)
      .gte(
        "occurred_at",
        brusselsLocalToInstant(addDays(mondayKey, -1), "00:00").toISOString(),
      )
      .lt(
        "occurred_at",
        brusselsLocalToInstant(addDays(mondayKey, 8), "00:00").toISOString(),
      )
      .order("occurred_at"),
    scheduleFor(supabase, {
      employeeId: context.employeeId,
      from: mondayKey < thisWeek.from ? mondayKey : thisWeek.from,
      to: viewedTo > nextWeek.to ? viewedTo : nextWeek.to,
    }),
  ]);
  if (error) throw new Error(`clock_events_unavailable:${error.code}`);

  const shifts = deriveShifts(effectiveEvents(eventRows.map(clockEventFromRow)));
  const thisWeekRows = scheduleRows.filter(
    (row) => row.day >= thisWeek.from && row.day <= thisWeek.to,
  );
  const nextWeekRows = scheduleRows.filter(
    (row) => row.day >= nextWeek.from && row.day <= nextWeek.to,
  );

  // Manager-made corrections on these days, so the employee sees who changed
  // their hours and why (their own rows, under RLS).
  const correctionIds = [
    ...new Set(
      eventRows.flatMap((row) => (row.correction_id ? [row.correction_id] : [])),
    ),
  ];
  const { data: managerRows, error: managerError } =
    correctionIds.length === 0
      ? { data: [], error: null }
      : await supabase
          .from("correction_requests")
          .select("id, reason, created_at")
          .eq("employee_id", context.employeeId)
          .eq("origin", "manager")
          .in("id", correctionIds);
  if (managerError) {
    throw new Error(`correction_requests_unavailable:${managerError.code}`);
  }
  const managerById = new Map(managerRows.map((row) => [row.id, row]));
  const managerByDay = groupManagerCorrections(
    eventRows.flatMap((row) => {
      const correction = row.correction_id
        ? managerById.get(row.correction_id)
        : undefined;
      return correction?.reason
        ? [
            {
              id: correction.id,
              day: brusselsDayKey(Date.parse(row.occurred_at)),
              reason: correction.reason,
              createdAt: correction.created_at,
            },
          ]
        : [];
    }),
  );

  const planned = buildHoursWeek({
    shifts,
    now,
    mondayKey,
    todayKey,
    planned: scheduleRows,
  });
  const week = {
    ...planned,
    days: planned.days.map((day) => ({
      ...day,
      managerCorrections: managerByDay.get(day.key) ?? [],
    })),
  };
  const hasHours = week.days.some((day) => day.hasShifts);

  return (
    <PageContent>
      <>
        <NavBar title={t("hours.heading")} refresh={{ at: now }} />
        <List className="pb-10">
          <WeekPager
            label={weekRangeLabel(mondayKey, todayKey)}
            previousHref={`/app/uren?week=${addDays(mondayKey, -7)}`}
            nextHref={isCurrent ? null : `/app/uren?week=${addDays(mondayKey, 7)}`}
            currentHref={isCurrent ? null : "/app/uren"}
          />

          <section className="flex flex-wrap items-end justify-between gap-4 rounded-card bg-card p-5 shadow-card">
            <div className="flex flex-col gap-1">
              <p className="text-subhead text-ink-2">{t("hours.weekTotalLabel")}</p>
              <p className="text-number">{formatBarTime(week.workedMs)}</p>
            </div>
            <div className="flex flex-col items-end gap-2">
              <span className="rounded-control bg-fill px-3 py-1 text-caption font-bold text-ink-2">
                {t("hours.indicative")}
              </span>
              {week.plannedMs !== null ? (
                <p className="text-subhead text-ink-2">
                  {t("hours.weekPlannedLabel", {
                    value: formatBarTime(week.plannedMs),
                  })}
                </p>
              ) : null}
            </div>
          </section>

          <Suspense fallback={null}>
            <ModuleSections views={modules} />
          </Suspense>

          {hasHours ? (
            <HoursList days={week.days} />
          ) : (
            <div className="rounded-card bg-card shadow-card">
              <EmptyState
                icon={CalendarDays}
                title={t("hours.emptyWeekTitle")}
                body={t("hours.emptyWeekBody")}
              />
            </div>
          )}

          <div className="flex flex-col gap-7 lg:max-w-readable">
            <section className="flex flex-col gap-3">
              <h2 className="px-1 text-title-3">{t("schedule.myScheduleHeading")}</h2>
              <div className="flex flex-col gap-6">
                <ScheduleBlocksList
                  heading={t("schedule.myScheduleThisWeek")}
                  rows={thisWeekRows}
                  testId="schedule-this-week"
                />
                <ScheduleBlocksList
                  heading={t("schedule.myScheduleNextWeek")}
                  rows={nextWeekRows}
                  testId="schedule-next-week"
                />
              </div>
            </section>

            <SelfExportLink heading={t("hours.downloadHeading")} />
          </div>
        </List>
      </>
    </PageContent>
  );
}
