import { CalendarDays, Download } from "lucide-react";

import { brusselsDayKey } from "@cloxa/domain";
import { formatBrusselsDate, formatBrusselsShortDate, t } from "@cloxa/i18n";

import { ExportTabs } from "@/components/exports/ExportTabs";
import { buttonClassName } from "@/components/ui/Button";
import { cx } from "@/components/ui/cx";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  ListNav,
  ListResults,
  ListToolbar,
  type ToolbarFilter,
} from "@/components/ui/ListToolbar";
import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import { PrintButton } from "@/components/ui/PrintButton";
import { WeekPager } from "@/components/ui/WeekPager";
import { requireManager } from "@/lib/auth/context";
import { nowMs } from "@/lib/clock/now";
import { addDays } from "@/lib/corrections/days";
import { listHref, parseListParams } from "@/lib/list/filter-state";
import { STATUTE_OPTIONS } from "@/lib/manage/labels";
import { pageTitle } from "@/lib/page-title";
import { previewHold } from "@/lib/preview";
import { formatWeeklyHours } from "@/lib/schedule/hours";
import {
  firstMonday,
  planPeriod,
  planWeeks,
  TEAM_PLAN_FILTER_KEYS,
  TEAM_PLAN_PATH,
  TEAM_PLAN_SPEC,
  weekOf,
} from "@/lib/schedule/team-plan";
import { loadTeamPlan } from "@/lib/schedule/team-plan-load";
import { mondayOfWeek, weekRangeLabel } from "@/lib/schedule/week-range";
import { createClient } from "@/lib/supabase/server";

export const metadata = pageTitle("teamPlan.heading");

const CELL = "border-t border-line px-3 py-2 align-top text-subhead tabular-nums";
const HEAD =
  "px-3 py-2 text-left text-caption font-semibold whitespace-nowrap text-ink-2";

/**
 * The schedule of the team, to print or to open in Excel: the choices on top, and under
 * them exactly what comes out of the printer. Everyone's weeks in one table; one person
 * with every earlier version is on their own page (`rooster/bericht`).
 */
export default async function TeamPlanPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await requireManager();
  await previewHold();
  const params = await searchParams;
  const values = parseListParams(TEAM_PLAN_SPEC, params);
  const now = nowMs();
  const todayKey = brusselsDayKey(now);
  const raw = params["vanaf"];
  const monday = firstMonday(Array.isArray(raw) ? raw[0] : raw, todayKey);
  const thisMonday = mondayOfWeek(todayKey);
  const weeks = planWeeks(monday, values);
  const plan = await loadTeamPlan(
    await createClient(),
    context.membership.organizationId,
    values,
    weeks,
  );
  const withTotal = values.totaal !== "nee";
  const siteName = plan.sites.find((site) => site.id === values.site)?.name;

  const keepFor = (day: string): Record<string, string> =>
    day === thisMonday ? {} : { vanaf: day };
  const hrefFor = (day: string) =>
    listHref(TEAM_PLAN_PATH, TEAM_PLAN_SPEC, values, {}, keepFor(day));
  const step = weeks.length * 7;

  const filters: ToolbarFilter[] = [
    {
      kind: "select",
      key: "weken",
      label: t("teamPlan.weeksLabel"),
      allLabel: t("teamPlan.weeks", { count: 1 }),
      options: [
        { value: "2", label: t("teamPlan.weeks", { count: 2 }) },
        { value: "4", label: t("teamPlan.weeks", { count: 4 }) },
      ],
      primary: true,
    },
    ...(plan.sites.length > 1
      ? [
          {
            kind: "select" as const,
            key: "site",
            label: t("manage.siteFilterLabel"),
            allLabel: t("manage.siteFilterAll"),
            options: plan.sites.map((site) => ({ value: site.id, label: site.name })),
            primary: true,
          },
        ]
      : []),
    {
      kind: "select",
      key: "persoon",
      label: t("teamPlan.personLabel"),
      allLabel: t("teamPlan.personAll"),
      options: plan.everyone.map((person) => ({
        value: person.id,
        label: person.name,
      })),
    },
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
    {
      kind: "select",
      key: "toon",
      label: t("teamPlan.showLabel"),
      allLabel: t("teamPlan.showPlanned"),
      options: [{ value: "iedereen", label: t("teamPlan.showEveryone") }],
    },
    {
      kind: "select",
      key: "totaal",
      label: t("teamPlan.totalLabel"),
      allLabel: t("teamPlan.totalYes"),
      options: [{ value: "nee", label: t("teamPlan.totalNo") }],
    },
  ];

  return (
    <PageContent>
      <div className="print:hidden">
        <NavBar
          title={t("exports.heading")}
          subtitle={t("teamPlan.intro")}
          back={{
            href: "/manage/meer",
            label: t("manageMore.heading"),
            phoneOnly: true,
          }}
          trailing={
            <>
              {/* Plain <a>: a prefetch would download it. */}
              <a
                href={listHref(
                  `${TEAM_PLAN_PATH}/excel`,
                  TEAM_PLAN_SPEC,
                  values,
                  {},
                  keepFor(monday),
                )}
                className={buttonClassName("secondary", "sm")}
              >
                <Download
                  aria-hidden="true"
                  className="size-5 shrink-0"
                  strokeWidth={2.25}
                />
                {t("teamPlan.excel")}
              </a>
              <PrintButton size="sm" label={t("scheduleNotice.print")} />
            </>
          }
        />
      </div>
      <div className="print-landscape flex flex-col gap-5 px-gutter pb-10 md:px-gutter-desktop print:p-0">
        <div className="contents print:hidden">
          <ExportTabs current="rooster" />
          <WeekPager
            label={weekRangeLabel(monday, todayKey)}
            previousHref={hrefFor(addDays(monday, -step))}
            nextHref={hrefFor(addDays(monday, step))}
            currentHref={monday === thisMonday ? null : hrefFor(thisMonday)}
          />
        </div>
        <ListNav
          basePath={TEAM_PLAN_PATH}
          spec={TEAM_PLAN_SPEC}
          values={values}
          filterKeys={TEAM_PLAN_FILTER_KEYS}
          keep={keepFor(monday)}
        >
          <div className="print:hidden">
            <ListToolbar
              filters={filters}
              count={t("list.countPeople", { count: plan.people.length })}
            />
          </div>
          <ListResults>
            <div className="hidden flex-col gap-1 pb-4 print:flex">
              <h1 className="text-title-2">
                {t("teamPlan.heading")}
                {siteName ? ` · ${siteName}` : null}
              </h1>
              <p className="text-subhead text-ink-2">
                {[
                  context.membership.organizationName,
                  planPeriod(weeks),
                  t("scheduleNotice.madeOn", {
                    date: formatBrusselsDate(new Date(now)),
                  }),
                ].join(" · ")}
              </p>
            </div>
            {plan.people.length === 0 ? (
              <div className="rounded-card bg-card shadow-card">
                <EmptyState
                  compact
                  icon={CalendarDays}
                  title={t("teamPlan.empty")}
                  body={t("teamPlan.emptyBody")}
                />
              </div>
            ) : (
              <div className="flex flex-col gap-6">
                {weeks.map((week) => {
                  const label = weekRangeLabel(week.from, todayKey);
                  return (
                    <section key={week.from} className="flex flex-col gap-2">
                      {weeks.length > 1 ? (
                        <h2 className="text-section">{label}</h2>
                      ) : null}
                      <div className="relative overflow-x-auto rounded-card bg-card shadow-card print:rounded-none print:shadow-none">
                        <table
                          aria-label={t("teamPlan.tableLabel", { week: label })}
                          className="w-full min-w-[54rem] border-collapse print:min-w-0"
                        >
                          <thead>
                            <tr>
                              <th scope="col" className={HEAD}>
                                {t("manageWeek.personColumn")}
                              </th>
                              {Array.from({ length: 7 }, (_, day) => {
                                const key = addDays(week.from, day);
                                return (
                                  <th key={key} scope="col" className={HEAD}>
                                    {formatBrusselsShortDate(
                                      new Date(`${key}T12:00:00Z`),
                                    )}
                                  </th>
                                );
                              })}
                              {withTotal ? (
                                <th scope="col" className={HEAD}>
                                  {t("teamPlan.totalColumn")}
                                </th>
                              ) : null}
                            </tr>
                          </thead>
                          <tbody>
                            {plan.people.map((person) => {
                              const { days, minutes } = weekOf(person, week);
                              return (
                                <tr key={person.id} className="break-inside-avoid">
                                  <th
                                    scope="row"
                                    className={cx(CELL, "text-left font-bold")}
                                  >
                                    {person.name}
                                  </th>
                                  {days.map((day) => (
                                    <td key={day.key} className={CELL}>
                                      {day.blocks.length === 0 ? (
                                        <span className="text-ink-2">
                                          {t("common.none")}
                                        </span>
                                      ) : (
                                        day.blocks.map((block) => (
                                          <span
                                            key={block}
                                            className="block whitespace-nowrap"
                                          >
                                            {block}
                                          </span>
                                        ))
                                      )}
                                    </td>
                                  ))}
                                  {withTotal ? (
                                    <td
                                      className={cx(
                                        CELL,
                                        "font-bold whitespace-nowrap",
                                      )}
                                    >
                                      {minutes > 0
                                        ? formatWeeklyHours(minutes)
                                        : t("common.none")}
                                    </td>
                                  ) : null}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  );
                })}
              </div>
            )}
          </ListResults>
        </ListNav>
      </div>
    </PageContent>
  );
}
