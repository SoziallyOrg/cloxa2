import Link from "next/link";
import type { Route } from "next";

import { brusselsDayKey, effectiveEvents, type ClockEvent } from "@cloxa/domain";
import {
  brusselsLocalToInstant,
  formatBrusselsDate,
  formatBrusselsShortDate,
  t,
} from "@cloxa/i18n";

import { formatDurationMs } from "@/components/clock/format";
import { buttonClassName } from "@/components/ui/Button";
import {
  ListNav,
  ListResults,
  ListToolbar,
  NoResults,
  type ToolbarFilter,
} from "@/components/ui/ListToolbar";
import { NavBar } from "@/components/ui/NavBar";
import { Notice } from "@/components/ui/Notice";
import { PageContent } from "@/components/ui/PageContent";
import { requireManager } from "@/lib/auth/context";
import { nowMs } from "@/lib/clock/now";
import { addDays, correctionWindowDays } from "@/lib/corrections/days";
import { parseListParams, type ListSpec } from "@/lib/list/filter-state";
import { loadBoardEventRows, toEvent } from "@/lib/manage/board-events";
import {
  leaverGraceEnd,
  loadTargetRoles,
  mayCorrect,
} from "@/lib/manage/correct-access";
import {
  correctedEmployeeId,
  correctionHref,
  employeeHref,
} from "@/lib/manage/correction-link";
import { effectiveRetentionYears } from "@/lib/manage/offboarding";
import {
  adjacentWeeks,
  hasWeekMark,
  isCorrectableDay,
  resolveWeek,
  weekCells,
  weekDays,
  weekNumber,
  weekParam,
  weekTotals,
  WEEK_SHOWS,
  type PlannedSpan,
  type WeekCell,
} from "@/lib/manage/week";
import { previewHold } from "@/lib/preview";
import { loadSchedules } from "@/lib/schedule/batch";
import { createClient } from "@/lib/supabase/server";

const DAY_MS = 24 * 3600 * 1000;

/** `?site=` and `?toon=`; the week itself (`?week=`) is resolved and carried separately. */
const WEEK_SPEC = {
  site: { kind: "id" },
  toon: { kind: "enum", values: WEEK_SHOWS },
} as const satisfies ListSpec;

const first = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

const noon = (key: string) => brusselsLocalToInstant(key, "12:00");

const TAG =
  "rounded-control border border-line px-1.5 text-caption-2 leading-5 text-ink-2";

function Tags({ cell }: { cell: WeekCell }) {
  const tags = [
    cell.edited ? t("manageWeek.markerEdited") : null,
    cell.open ? t("manageWeek.markerOpen") : null,
    cell.long ? t("manageWeek.markerLong") : null,
    cell.missing ? t("manageWeek.markerMissing") : null,
  ].filter((tag): tag is string => tag !== null);
  if (tags.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {tags.map((tag) => (
        <span key={tag} className={TAG}>
          {tag}
        </span>
      ))}
    </span>
  );
}

/** The small "+30 min" under the hours, with the full sentence for screen readers. */
function Delta({ cell }: { cell: WeekCell }) {
  if (cell.deltaMs === null || cell.plannedMs === 0) return null;
  const value = formatDurationMs(Math.abs(cell.deltaMs));
  const spoken =
    cell.deltaMs === 0
      ? t("manageWeek.deltaSame")
      : t(cell.deltaMs > 0 ? "manageWeek.deltaMore" : "manageWeek.deltaLess", {
          value,
        });
  return (
    <>
      {cell.deltaMs !== 0 ? (
        <span aria-hidden="true" className="text-caption text-ink-2 tabular-nums">
          {t(
            cell.deltaMs > 0
              ? "manageWeek.deltaShortMore"
              : "manageWeek.deltaShortLess",
            { value },
          )}
        </span>
      ) : null}
      <span className="sr-only">{spoken}</span>
    </>
  );
}

function CellBody({ cell }: { cell: WeekCell }) {
  const empty = cell.workedMs === 0 && cell.plannedMs === 0 && !cell.open;
  return (
    <span className="flex flex-col items-start gap-0.5">
      {empty ? (
        <>
          <span aria-hidden="true" className="text-body text-ink-2">
            {t("common.none")}
          </span>
          <span className="sr-only">{t("manageWeek.noHours")}</span>
        </>
      ) : (
        <>
          <span className="text-body font-bold tabular-nums">
            {cell.workedMs > 0 ? formatDurationMs(cell.workedMs) : t("common.none")}
          </span>
          {cell.plannedMs > 0 ? (
            <span className="text-caption text-ink-2 tabular-nums">
              {t("manageWeek.plannedValue", {
                value: formatDurationMs(cell.plannedMs),
              })}
            </span>
          ) : null}
          <Delta cell={cell} />
          <Tags cell={cell} />
        </>
      )}
    </span>
  );
}

export default async function ManageWeekPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Layouts don't re-run on client navigation, so every page checks too.
  const context = await requireManager();
  await previewHold();
  const supabase = await createClient();
  const organizationId = context.membership.organizationId;
  const now = nowMs();
  const todayKey = brusselsDayKey(now);
  const params = await searchParams;
  const listValues = parseListParams(WEEK_SPEC, params);
  const siteRaw = listValues.site;
  const show = (listValues.toon ?? null) as (typeof WEEK_SHOWS)[number] | null;
  const correctedId = correctedEmployeeId(params.gecorrigeerd);

  // The organization, sites and site assignments need nothing from each other.
  const [
    { data: organization, error: organizationError },
    { data: siteRows, error: sitesError },
    { data: assignmentRows, error: assignmentsError },
  ] = await Promise.all([
    supabase
      .from("organizations")
      .select("settings")
      .eq("id", organizationId)
      .maybeSingle(),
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
  ]);
  if (organizationError) {
    throw new Error(`organization_unavailable:${organizationError.code}`);
  }
  if (sitesError) throw new Error(`sites_unavailable:${sitesError.code}`);
  if (assignmentsError) {
    throw new Error(`site_assignments_unavailable:${assignmentsError.code}`);
  }
  const retentionYears = effectiveRetentionYears(organization?.settings);
  // The oldest day a manager's correction is still accepted (the picker's days).
  const oldestCorrectableDay = addDays(
    todayKey,
    -(correctionWindowDays(organization?.settings) - 1),
  );

  const monday = resolveWeek(params.week, todayKey, retentionYears);
  const days = weekDays(monday);
  const weekStart = brusselsLocalToInstant(monday, "00:00").getTime();
  const weekEnd = brusselsLocalToInstant(addDays(monday, 7), "00:00").getTime();
  const { previous, next } = adjacentWeeks(monday, todayKey, retentionYears);
  const currentMonday = resolveWeek(undefined, todayKey, retentionYears);

  const selectedSiteId =
    siteRaw && siteRows.some((site) => site.id === siteRaw) ? siteRaw : null;

  // Everyone still in service, plus leavers whose last day is in or after this
  // week (they worked here). Anonymised people have no name to show.
  const { data: employeeRows, error: employeesError } = await supabase
    .from("employees")
    .select("id, display_name, user_id, left_at, anonymised_at")
    .eq("organization_id", organizationId)
    .is("anonymised_at", null)
    .or(`active.eq.true,left_at.gte.${monday}`)
    .order("display_name");
  if (employeesError) throw new Error(`employees_unavailable:${employeesError.code}`);

  const sitesByEmployee = new Map<string, Set<string>>();
  for (const row of assignmentRows) {
    if (row.employee_id === null) continue;
    const set = sitesByEmployee.get(row.employee_id) ?? new Set<string>();
    set.add(row.site_id);
    sitesByEmployee.set(row.employee_id, set);
  }
  const people = selectedSiteId
    ? employeeRows.filter((employee) =>
        sitesByEmployee.get(employee.id)?.has(selectedSiteId),
      )
    : employeeRows;
  const employeeIds = people.map((employee) => employee.id);

  // One events read for the whole team (all pages) and one batched plan read,
  // started together. A day after the week catches the clock-out of a night shift.
  const [eventRows, targetRoles, plans] = await Promise.all([
    loadBoardEventRows(
      supabase,
      organizationId,
      employeeIds,
      weekStart,
      weekEnd + DAY_MS,
      { openShiftLookup: false },
    ),
    loadTargetRoles(
      supabase,
      context.membership.role,
      organizationId,
      people.flatMap((employee) => (employee.user_id ? [employee.user_id] : [])),
    ),
    loadSchedules(supabase, {
      organizationId,
      employeeIds,
      from: days[0]!,
      to: days[6]!,
    }),
  ]);
  const eventsByEmployee = new Map<string, ClockEvent[]>();
  for (const row of eventRows) {
    const list = eventsByEmployee.get(row.employee_id) ?? [];
    list.push(toEvent(row));
    eventsByEmployee.set(row.employee_id, list);
  }
  const rows = people.map((employee) => {
    const blocks: PlannedSpan[] = (plans.get(employee.id) ?? []).map((block) => ({
      start: Date.parse(block.start_at),
      end: Date.parse(block.end_at),
    }));
    const cells = weekCells({
      days,
      // Effective events inside the week's reach; earlier history only mattered for the board.
      events: effectiveEvents(eventsByEmployee.get(employee.id) ?? []),
      blocks,
      now,
    });
    const graceEnd = leaverGraceEnd(employee.left_at, employee.anonymised_at, todayKey);
    const allowed = mayCorrect(
      { role: context.membership.role, employeeId: context.employeeId },
      {
        employeeId: employee.id,
        userId: employee.user_id,
        role: employee.user_id ? targetRoles.get(employee.user_id) : undefined,
        inactive: employee.left_at !== null && graceEnd === null,
      },
    );
    return { employee, cells, totals: weekTotals(cells), allowed };
  });
  // The mark filter works on the flags the cells already carry.
  const shownRows = rows.filter((row) => hasWeekMark(row.cells, show));

  const correctedName = correctedId
    ? (employeeRows.find((employee) => employee.id === correctedId)?.display_name ??
      null)
    : null;
  const label = weekParam(monday);
  const from = formatBrusselsDate(noon(days[0]!));
  const to = formatBrusselsDate(noon(days[6]!));
  const hrefFor = (week: string) =>
    `/manage/week?${new URLSearchParams({
      week: weekParam(week),
      ...(selectedSiteId ? { site: selectedSiteId } : {}),
      ...(show ? { toon: show } : {}),
    }).toString()}`;
  const siteName = selectedSiteId
    ? siteRows.find((site) => site.id === selectedSiteId)?.name
    : null;

  const filters: ToolbarFilter[] = [
    ...(siteRows.length > 1
      ? [
          {
            kind: "select" as const,
            key: "site",
            label: t("manageWeek.siteScopeLabel"),
            allLabel: t("manage.siteFilterAll"),
            options: siteRows.map((site) => ({ value: site.id, label: site.name })),
            primary: true,
          },
        ]
      : []),
    {
      kind: "select",
      key: "toon",
      label: t("manageWeek.showLabel"),
      allLabel: t("manageWeek.showAll"),
      options: [
        { value: "open", label: t("manageWeek.showOpen") },
        { value: "missing", label: t("manageWeek.showMissing") },
        { value: "edited", label: t("manageWeek.showEdited") },
        { value: "long", label: t("manageWeek.showLong") },
      ],
      primary: true,
    },
  ];

  return (
    <PageContent>
      <NavBar
        title={t("manageWeek.heading")}
        subtitle={[t("manageWeek.weekLabel", { week: weekNumber(monday) }), siteName]
          .filter(Boolean)
          .join(" · ")}
      />
      <div className="flex flex-col gap-5 px-gutter pb-10 md:px-gutter-desktop">
        <nav
          aria-label={t("manageWeek.pagerLabel")}
          className="flex flex-wrap items-center gap-3"
        >
          {previous ? (
            <Link
              href={hrefFor(previous) as Route}
              className={buttonClassName("secondary", "sm")}
            >
              {t("manageWeek.previous")}
            </Link>
          ) : null}
          <p className="text-headline tabular-nums" aria-live="polite">
            {t("manageWeek.rangeLabel", { from, to })}
          </p>
          {next ? (
            <Link
              href={hrefFor(next) as Route}
              className={buttonClassName("secondary", "sm")}
            >
              {t("manageWeek.next")}
            </Link>
          ) : null}
          {monday !== currentMonday ? (
            <Link
              href={hrefFor(currentMonday) as Route}
              className={buttonClassName("plain", "sm")}
            >
              {t("manageWeek.thisWeek")}
            </Link>
          ) : null}
        </nav>

        <p className="text-subhead text-ink-2">{t("manageWeek.note")}</p>

        {correctedName ? (
          <Notice tone="success">
            {t("manageCorrection.saved", { name: correctedName })}
          </Notice>
        ) : null}

        <ListNav
          basePath="/manage/week"
          spec={WEEK_SPEC}
          values={{ ...listValues, site: selectedSiteId }}
          filterKeys={["site", "toon"]}
          keep={monday === currentMonday ? {} : { week: label }}
        >
          <ListToolbar
            filters={filters}
            count={t("list.countPeople", { count: shownRows.length })}
            {...(selectedSiteId ? { note: t("manageWeek.siteScopeNote") } : {})}
          />
          <ListResults>
            {rows.length === 0 ? (
              <div className="rounded-card bg-card p-6 shadow-card">
                <p className="text-headline">{t("manageWeek.empty")}</p>
                <p className="text-body text-ink-2">{t("manageWeek.emptyHint")}</p>
              </div>
            ) : shownRows.length === 0 ? (
              <NoResults />
            ) : (
              <div className="overflow-x-auto rounded-card bg-card shadow-card">
                <table
                  aria-label={t("manageWeek.tableLabel", { week: label })}
                  className="w-full min-w-[56rem] border-collapse text-left"
                >
                  <thead>
                    <tr className="border-b border-line">
                      <th
                        scope="col"
                        className="sticky left-0 z-10 bg-card px-4 py-3 text-caption whitespace-nowrap text-ink-2"
                      >
                        {t("manageWeek.personColumn")}
                      </th>
                      {days.map((key) => (
                        <th
                          key={key}
                          scope="col"
                          aria-current={key === todayKey ? "date" : undefined}
                          className={`px-2 py-3 text-caption whitespace-nowrap ${
                            key === todayKey ? "font-bold text-forest" : "text-ink-2"
                          }`}
                        >
                          {formatBrusselsShortDate(noon(key))}
                          {key === todayKey ? (
                            <span className="sr-only"> ({t("manageWeek.today")})</span>
                          ) : null}
                        </th>
                      ))}
                      <th
                        scope="col"
                        className="px-4 py-3 text-caption whitespace-nowrap text-ink-2"
                      >
                        {t("manageWeek.totalColumn")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {shownRows.map(({ employee, cells, totals, allowed }) => (
                      <tr key={employee.id} className="border-t border-line align-top">
                        <th
                          scope="row"
                          className="sticky left-0 z-10 bg-card px-4 py-3 text-body font-bold"
                        >
                          <Link
                            href={
                              employeeHref(employee.id, {
                                from: "week",
                                week: label,
                                site: selectedSiteId,
                              }) as Route
                            }
                            className="focus-ring inline-flex min-h-touch-target items-center rounded-control"
                          >
                            {employee.display_name}
                          </Link>
                        </th>
                        {cells.map((cell) => {
                          const insideWindow = isCorrectableDay(
                            cell.key,
                            todayKey,
                            oldestCorrectableDay,
                            employee.left_at,
                          );
                          const day = formatBrusselsShortDate(noon(cell.key));
                          const link = allowed && insideWindow;
                          // Past days the correction window no longer reaches are
                          // shown, but have no link; say why for screen readers.
                          const locked = cell.key <= todayKey && !insideWindow;
                          return (
                            <td
                              key={cell.key}
                              className={`p-1 ${cell.key === todayKey ? "bg-working-tint" : ""}`}
                            >
                              {link ? (
                                <Link
                                  href={
                                    correctionHref(employee.id, {
                                      date: cell.key,
                                      returnTo: "week",
                                      week: label,
                                      site: selectedSiteId,
                                    }) as Route
                                  }
                                  className="focus-ring block min-h-[4.5rem] rounded-control px-2 py-2 pressable hover:bg-fill"
                                >
                                  <span className="sr-only">
                                    {t("manageWeek.cellOpenLabel", {
                                      name: employee.display_name,
                                      day,
                                    })}
                                    :{" "}
                                  </span>
                                  <CellBody cell={cell} />
                                </Link>
                              ) : (
                                <div
                                  className={`min-h-[4.5rem] px-2 py-2 ${locked ? "opacity-70" : ""}`}
                                >
                                  <CellBody cell={cell} />
                                  {locked ? (
                                    <span className="sr-only">
                                      {t("manageWeek.cellLocked")}
                                    </span>
                                  ) : null}
                                </div>
                              )}
                            </td>
                          );
                        })}
                        <td className="px-4 py-3">
                          <span className="flex flex-col items-start gap-0.5">
                            <span className="text-body font-bold tabular-nums">
                              {totals.workedMs > 0
                                ? formatDurationMs(totals.workedMs)
                                : t("common.none")}
                            </span>
                            {totals.plannedMs > 0 ? (
                              <span className="text-caption text-ink-2 tabular-nums">
                                {t("manageWeek.plannedValue", {
                                  value: formatDurationMs(totals.plannedMs),
                                })}
                              </span>
                            ) : null}
                            <span className="sr-only">
                              {t("manageWeek.indicative")}
                            </span>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </ListResults>
        </ListNav>

        <ul
          aria-label={t("manageWeek.legendLabel")}
          className="flex flex-col gap-1 text-subhead text-ink-2"
        >
          <li>{t("manageWeek.legendEdited")}</li>
          <li>{t("manageWeek.legendOpen")}</li>
          <li>{t("manageWeek.legendLong")}</li>
          <li>{t("manageWeek.legendMissing")}</li>
          <li>{t("manageWeek.legendLocked")}</li>
        </ul>
      </div>
    </PageContent>
  );
}
