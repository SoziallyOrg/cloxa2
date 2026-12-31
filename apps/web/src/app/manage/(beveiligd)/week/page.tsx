import Link from "next/link";
import type { Route } from "next";
import {
  CircleAlert,
  CircleSlash,
  Clock,
  PencilLine,
  Play,
  type LucideIcon,
} from "lucide-react";

import { brusselsDayKey, effectiveEvents, type ClockEvent } from "@cloxa/domain";
import {
  brusselsLocalToInstant,
  formatBrusselsShortDate,
  t,
  type CatalogKey,
} from "@cloxa/i18n";

import { formatDurationMs } from "@/components/clock/format";
import { WeekChanges } from "@/components/manage/WeekChanges";
import { ArrivalNotice } from "@/components/ui/ArrivalNotice";
import { cx } from "@/components/ui/cx";
import {
  ListNav,
  ListResults,
  ListToolbar,
  NoResults,
  type ToolbarFilter,
} from "@/components/ui/ListToolbar";
import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import { WeekPager } from "@/components/ui/WeekPager";
import { requireManager } from "@/lib/auth/context";
import { nowMs } from "@/lib/clock/now";
import { addDays, correctionWindowDays } from "@/lib/corrections/days";
import { parseListParams } from "@/lib/list/filter-state";
import { loadBoardEventRows, loadRowsToStop, toEvent } from "@/lib/manage/board-events";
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
import { overviewHref, WEEK_SPEC, type OverviewState } from "@/lib/manage/overviews";
import { loadSitesByEmployee } from "@/lib/manage/site-assignments";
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
  type PlannedSpan,
  type WeekCell,
  type WeekShow,
} from "@/lib/manage/week";
import { loadWeekChanges } from "@/lib/manage/week-changes";
import { previewHold } from "@/lib/preview";
import { loadSchedules } from "@/lib/schedule/batch";
import { weekRangeLabel } from "@/lib/schedule/week-range";
import { allPages } from "@/lib/supabase/paginate";
import { createClient } from "@/lib/supabase/server";
import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle("manageWeek.heading");

const DAY_MS = 24 * 3600 * 1000;

const noon = (key: string) => brusselsLocalToInstant(key, "12:00");

/** Every mark has its own sign and colour, and always the word. */
const MARKS = {
  edited: {
    icon: PencilLine,
    tone: "bg-break-tint text-break-ink",
    label: "manageWeek.markerEdited",
  },
  open: {
    icon: Play,
    tone: "bg-working-tint text-forest",
    label: "manageWeek.markerOpen",
  },
  stopMissing: {
    icon: CircleAlert,
    tone: "bg-danger-tint text-danger-tint-ink",
    label: "manageWeek.markerStopMissing",
  },
  long: {
    icon: Clock,
    tone: "bg-break-tint text-break-ink",
    label: "manageWeek.markerLong",
  },
  missing: {
    icon: CircleSlash,
    tone: "bg-danger-tint text-danger-tint-ink",
    label: "manageWeek.markerMissing",
  },
} as const satisfies Record<
  string,
  { icon: LucideIcon; tone: string; label: CatalogKey }
>;

function Mark({ mark }: { mark: keyof typeof MARKS }) {
  const { icon: Icon, tone, label } = MARKS[mark];
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 rounded-[8px] px-1.5 py-0.5 text-caption-2 leading-4 font-semibold whitespace-nowrap",
        tone,
      )}
    >
      <Icon aria-hidden="true" className="size-3 shrink-0" strokeWidth={2.5} />
      {t(label)}
    </span>
  );
}

function Tags({ cell }: { cell: WeekCell }) {
  const marks = [
    cell.edited ? "edited" : null,
    cell.stopMissing ? "stopMissing" : cell.open ? "open" : null,
    cell.long ? "long" : null,
    cell.missing ? "missing" : null,
  ].filter((mark): mark is keyof typeof MARKS => mark !== null);
  if (marks.length === 0) return null;
  return (
    <span className="mt-0.5 flex flex-wrap gap-1">
      {marks.map((mark) => (
        <Mark key={mark} mark={mark} />
      ))}
    </span>
  );
}

const LEGEND = [
  ["edited", "manageWeek.legendEdited"],
  ["missing", "manageWeek.legendMissing"],
  ["open", "manageWeek.legendOpen"],
  ["stopMissing", "manageWeek.legendStopMissing"],
  ["long", "manageWeek.legendLong"],
] as const satisfies readonly (readonly [keyof typeof MARKS, CatalogKey])[];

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

/** One day of one person. `editable`: the hours are underlined, as the legend says. */
function CellBody({ cell, editable = false }: { cell: WeekCell; editable?: boolean }) {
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
          <span
            className={cx(
              // Smaller on a laptop, so that "7 u 59 min" stays on one line.
              "text-subhead font-bold tabular-nums 2xl:text-body",
              editable &&
                cell.workedMs > 0 &&
                "underline decoration-ink-3 decoration-1 underline-offset-4 group-hover:decoration-forest",
            )}
          >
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
  const show = (listValues.toon ?? null) as WeekShow | null;
  const correctedId = correctedEmployeeId(params.gecorrigeerd);

  // The organization, sites and site assignments need nothing from each other.
  const [
    { data: organization, error: organizationError },
    { data: siteRows, error: sitesError },
    sitesByEmployee,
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
    loadSitesByEmployee(supabase, organizationId),
  ]);
  if (organizationError) {
    throw new Error(`organization_unavailable:${organizationError.code}`);
  }
  if (sitesError) throw new Error(`sites_unavailable:${sitesError.code}`);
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
  const employeeRows = await allPages<{
    id: string;
    display_name: string;
    user_id: string | null;
    left_at: string | null;
    anonymised_at: string | null;
  }>("employees", (from, to) =>
    supabase
      .from("employees")
      .select("id, display_name, user_id, left_at, anonymised_at")
      .eq("organization_id", organizationId)
      .is("anonymised_at", null)
      .or(`active.eq.true,left_at.gte.${monday}`)
      .order("display_name")
      .order("id")
      .range(from, to),
  );

  const people = selectedSiteId
    ? employeeRows.filter((employee) =>
        sitesByEmployee.get(employee.id)?.has(selectedSiteId),
      )
    : employeeRows;
  const employeeIds = people.map((employee) => employee.id);

  // One events read for the whole team (all pages) and one batched plan read,
  // started together. A day more on both sides: a night shift can start before
  // this week or end after it. A stop that came even later is read after this.
  const [windowRows, targetRoles, plans] = await Promise.all([
    loadBoardEventRows(
      supabase,
      organizationId,
      employeeIds,
      weekStart - DAY_MS,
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
  const eventRows =
    weekEnd + DAY_MS < now
      ? [
          ...windowRows,
          ...(await loadRowsToStop(supabase, organizationId, windowRows, {
            until: weekEnd + DAY_MS,
            startedBefore: weekEnd,
          })),
        ]
      : windowRows;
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
  const weekIds = new Set(days);
  const changes = await loadWeekChanges(supabase, {
    organizationId,
    names: new Map(people.map((employee) => [employee.id, employee.display_name])),
    // A void keeps the time of what it removed, so a removal is found as well.
    correctionIds: [
      ...new Set(
        eventRows.flatMap((row) =>
          row.correction_id && weekIds.has(brusselsDayKey(Date.parse(row.occurred_at)))
            ? [row.correction_id]
            : [],
        ),
      ),
    ],
    from: days[0]!,
    to: days[6]!,
  });
  const canReadLog =
    context.membership.role === "owner" || context.membership.role === "admin";
  // The mark filter works on the flags the cells already carry.
  const shownRows = rows.filter((row) => hasWeekMark(row.cells, show));

  const correctedName = correctedId
    ? (employeeRows.find((employee) => employee.id === correctedId)?.display_name ??
      null)
    : null;
  const label = weekParam(monday);
  // This list as it is now: where a person's page and a correction lead back to.
  const here = {
    place: "week",
    week: label,
    filters: { ...listValues, site: selectedSiteId },
  } satisfies OverviewState;
  const hrefFor = (week: string) => overviewHref({ ...here, week: weekParam(week) });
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
        refresh={{ at: now }}
        trailing={
          <WeekChanges
            changes={changes}
            logHref={canReadLog ? `/manage/meer/audit?from=${days[0]}` : null}
          />
        }
      />
      <div className="flex flex-col gap-5 px-gutter pb-10 md:px-gutter-desktop">
        <WeekPager
          label={weekRangeLabel(monday, todayKey)}
          previousHref={previous ? hrefFor(previous) : null}
          nextHref={next ? hrefFor(next) : null}
          currentHref={monday === currentMonday ? null : hrefFor(currentMonday)}
        />

        <p className="text-subhead text-ink-2">{t("manageWeek.note")}</p>

        {correctedName ? (
          <ArrivalNotice param="gecorrigeerd">
            {t("manageCorrection.saved", { name: correctedName })}
          </ArrivalNotice>
        ) : null}

        <ListNav
          basePath="/manage/week"
          spec={WEEK_SPEC}
          values={here.filters}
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
              <div className="relative overflow-x-auto rounded-card bg-card shadow-card">
                <table
                  aria-label={t("manageWeek.tableLabel", { week: label })}
                  className="w-full min-w-[46rem] border-collapse text-left xl:min-w-[56rem]"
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
                            href={employeeHref(employee.id, here) as Route}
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
                                      origin: here,
                                    }) as Route
                                  }
                                  className="group focus-ring block min-h-[4.5rem] rounded-control px-2 py-2 pressable hover:bg-fill"
                                >
                                  <span className="sr-only">
                                    {t("manageWeek.cellOpenLabel", {
                                      name: employee.display_name,
                                      day,
                                    })}
                                    :{" "}
                                  </span>
                                  <CellBody cell={cell} editable />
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

        <section
          aria-label={t("manageWeek.legendLabel")}
          className="flex flex-col gap-3 text-subhead text-ink-2"
        >
          <ul className="grid gap-x-7 gap-y-2 lg:grid-cols-2">
            {LEGEND.map(([mark, text]) => (
              <li key={mark} className="flex items-start gap-3">
                <span className="w-32 shrink-0">
                  <Mark mark={mark} />
                </span>
                <span className="min-w-0">{t(text)}</span>
              </li>
            ))}
          </ul>
          <p>
            {t("manageWeek.legendEditable")} {t("manageWeek.legendLocked")}
          </p>
        </section>
      </div>
    </PageContent>
  );
}
