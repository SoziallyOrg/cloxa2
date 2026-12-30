import { CalendarDays } from "lucide-react";

import { scheduleFor } from "@cloxa/db";
import { brusselsDayKey, deriveShifts, effectiveEvents } from "@cloxa/domain";
import { brusselsLocalToInstant, formatBrusselsDate, t } from "@cloxa/i18n";
import { modulesFor } from "@cloxa/modules";

import { formatBarTime } from "@/components/clock/clock-bar";
import {
  HOURS_ASIDE,
  HOURS_GRID,
  HOURS_SCHEDULE,
  HOURS_TOTAL,
} from "@/components/employee/hours-layout";
import { HoursList } from "@/components/employee/HoursList";
import {
  buildHoursWeek,
  groupManagerCorrections,
  parseWeekParam,
} from "@/components/employee/hours-week";
import { ScheduleBlocksList } from "@/components/employee/ScheduleBlocksList";
import { SelfExportLink } from "@/components/exports/SelfExportLink";
import { ModuleSection } from "@/components/modules/ModuleSection";
import { cx } from "@/components/ui/cx";
import { EmptyState } from "@/components/ui/EmptyState";
import { List } from "@/components/ui/List";
import { NavBar } from "@/components/ui/NavBar";
import { CARD } from "@/components/ui/page-columns";
import { PageContent } from "@/components/ui/PageContent";
import { WeekPager } from "@/components/ui/WeekPager";
import { requireEmployeeArea } from "@/lib/auth/context";
import { previewHold } from "@/lib/preview";
import { openAtEnd, readToStop } from "@/lib/clock/read-to-stop";
import { CLOCK_EVENT_COLUMNS, clockEventFromRow } from "@/lib/modules/events";
import { loadEnabledModules, loadModuleData, loadYearFacts } from "@/lib/modules/load";
import { viewModule } from "@/lib/modules/message";
import { nowMs } from "@/lib/clock/now";
import { addDays } from "@/lib/corrections/days";
import {
  mondayOfWeek,
  planRanges,
  upcomingWeeks,
  weekRangeLabel,
} from "@/lib/schedule/week-range";
import { createClient } from "@/lib/supabase/server";
import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle("hours.heading");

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
    loadYearFacts(supabase, context.membership.organizationId, context.employeeId, now),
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
  const windowEnd = brusselsLocalToInstant(addDays(mondayKey, 8), "00:00").getTime();
  // Events, the plan and the module counters (ADR 008, current week only) are
  // independent: one round of reads. The counters are awaited too: they stand
  // above the days and would push them down if they arrived later.
  const [{ data: windowRows, error }, planRows, views, lastSaved] = await Promise.all([
    // A day's buffer on both sides: a night shift from the Sunday before still
    // derives right, and a Sunday-night shift keeps its Monday clock-out. A stop
    // that came even later is read after this (`readToStop`).
    supabase
      .from("clock_events")
      .select(CLOCK_EVENT_COLUMNS)
      .eq("organization_id", context.membership.organizationId)
      .eq("employee_id", context.employeeId)
      .gte(
        "occurred_at",
        brusselsLocalToInstant(addDays(mondayKey, -1), "00:00").toISOString(),
      )
      .lt("occurred_at", new Date(windowEnd).toISOString())
      .order("occurred_at"),
    Promise.all(
      planRanges(mondayKey, todayKey).map((range) =>
        scheduleFor(supabase, { employeeId: context.employeeId, ...range }),
      ),
    ),
    moduleViews(context, supabase, now, isCurrent),
    supabase
      .from("schedules")
      .select("created_at")
      .eq("organization_id", context.membership.organizationId)
      .eq("employee_id", context.employeeId)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (error) throw new Error(`clock_events_unavailable:${error.code}`);
  const scheduleRows = planRows.flat();
  const windowEvents = windowRows.map(clockEventFromRow);
  const openSince =
    windowEnd < now
      ? openAtEnd(
          windowEvents,
          brusselsLocalToInstant(addDays(mondayKey, 7), "00:00").getTime(),
        )
      : null;
  const eventRows =
    openSince === null
      ? windowRows
      : [
          ...windowRows,
          ...(await readToStop(
            windowEvents,
            openSince,
            clockEventFromRow,
            async (offset, size) => {
              const later = await supabase
                .from("clock_events")
                .select(CLOCK_EVENT_COLUMNS)
                .eq("employee_id", context.employeeId)
                .gte("occurred_at", new Date(windowEnd).toISOString())
                .order("occurred_at")
                .order("id")
                .range(offset, offset + size - 1);
              if (later.error) {
                throw new Error(`clock_events_unavailable:${later.error.code}`);
              }
              return later.data;
            },
          )),
        ];

  const shifts = deriveShifts(effectiveEvents(eventRows.map(clockEventFromRow)));
  // This week and the next always; the two after that only with work in them.
  const scheduleWeeks = upcomingWeeks(todayKey)
    .map((range, index) => ({
      ...range,
      index,
      rows: scheduleRows.filter((row) => row.day >= range.from && row.day <= range.to),
    }))
    .filter(({ index, rows }) => index < 2 || rows.length > 0);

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
          .eq("organization_id", context.membership.organizationId)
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

          <div className="@container">
            <div className={HOURS_GRID}>
              <div className="flex min-w-0 flex-col gap-5">
                <section className={HOURS_TOTAL}>
                  <p className="text-subhead text-ink-2">{t("hours.weekTotalLabel")}</p>
                  <p className="text-number">{formatBarTime(week.workedMs)}</p>
                  {week.plannedMs !== null ? (
                    <p className="text-subhead text-ink-2">
                      {t("hours.weekPlannedLabel", {
                        value: formatBarTime(week.plannedMs),
                      })}
                    </p>
                  ) : null}
                  <span className="text-subhead text-ink-2">
                    {t("hours.indicative")}
                  </span>
                </section>

                {hasHours ? (
                  <HoursList days={week.days} />
                ) : (
                  <div className="rounded-card bg-card shadow-card">
                    <EmptyState
                      compact
                      icon={CalendarDays}
                      title={t("hours.emptyWeekTitle")}
                      body={t("hours.emptyWeekBody")}
                    />
                  </div>
                )}

                {views.map((view) => (
                  <ModuleSection key={view.id} view={view} />
                ))}
              </div>

              <div className={HOURS_ASIDE}>
                <section className={cx(CARD, "flex min-w-0 flex-col gap-4")}>
                  <h2 className="text-title-3">{t("schedule.myScheduleHeading")}</h2>
                  <div className={HOURS_SCHEDULE}>
                    {scheduleWeeks.map(({ index, from, rows }) => (
                      <ScheduleBlocksList
                        key={from}
                        heading={
                          index === 0
                            ? t("schedule.myScheduleThisWeek")
                            : index === 1
                              ? t("schedule.myScheduleNextWeek")
                              : weekRangeLabel(from, todayKey)
                        }
                        rows={rows}
                        testId={
                          index === 0
                            ? "schedule-this-week"
                            : index === 1
                              ? "schedule-next-week"
                              : `schedule-week-${from}`
                        }
                      />
                    ))}
                  </div>
                  {/* A nicety: without the date the plan itself is still there. */}
                  {lastSaved.data ? (
                    <p className="text-subhead text-ink-2">
                      {t("schedule.myScheduleChanged", {
                        date: formatBrusselsDate(new Date(lastSaved.data.created_at)),
                      })}
                    </p>
                  ) : null}
                </section>

                <SelfExportLink heading={t("hours.downloadHeading")} />
              </div>
            </div>
          </div>
        </List>
      </>
    </PageContent>
  );
}
