import { notFound } from "next/navigation";

import { brusselsDayKey } from "@cloxa/domain";
import { formatBrusselsDate, t, type CatalogKey } from "@cloxa/i18n";
import type { SchedulePattern } from "@cloxa/db";

import { ScheduleEditor } from "@/components/manage/ScheduleEditor";
import { cx } from "@/components/ui/cx";
import { Row, Section } from "@/components/ui/List";
import { NavBar } from "@/components/ui/NavBar";
import { Notice } from "@/components/ui/Notice";
import { CARD } from "@/components/ui/page-columns";
import { PageContent } from "@/components/ui/PageContent";
import { requireManager } from "@/lib/auth/context";
import { previewHold } from "@/lib/preview";
import { nowMs } from "@/lib/clock/now";
import { patternToFormState } from "@/lib/schedule/form-state";
import { employeeHref, parseEmployeeReturn } from "@/lib/manage/correction-link";
import { mayPlan } from "@/lib/manage/plan-access";
import { formatWeeklyHours, weeklyMinutes } from "@/lib/schedule/hours";
import { nextMonday } from "@/lib/schedule/lead-time";
import {
  classifyScheduleVersions,
  daysWithChange,
  pickEditorBase,
  weeklyVersions,
  type ScheduleVersionStatus,
} from "@/lib/schedule/versions";
import { createClient } from "@/lib/supabase/server";

import { setScheduleAction } from "./actions";
import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle("schedule.heading");

const HISTORY_GROUPS: readonly {
  statuses: readonly ScheduleVersionStatus[];
  heading: CatalogKey;
}[] = [
  { statuses: ["planned"], heading: "schedule.historyPlannedHeading" },
  { statuses: ["current"], heading: "schedule.historyCurrentHeading" },
  { statuses: ["previous", "replaced"], heading: "schedule.historyHeading" },
];

export default async function ManageEmployeeSchedulePage({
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
    .select("id, display_name, user_id")
    .eq("organization_id", context.membership.organizationId)
    .eq("id", id)
    .maybeSingle();
  if (employeeError) throw new Error(`employee_unavailable:${employeeError.code}`);
  if (!employee) notFound();

  const { data: versionRows, error: versionsError } = await supabase
    .from("schedules")
    .select("id, version, valid_from, pattern, day_change, created_by, created_at")
    .eq("organization_id", context.membership.organizationId)
    .eq("employee_id", employee.id)
    .order("valid_from", { ascending: false })
    .order("version", { ascending: false });
  if (versionsError) throw new Error(`schedules_unavailable:${versionsError.code}`);

  const now = nowMs();
  const todayKey = brusselsDayKey(now);
  // A planned future version is edited in place of the one in force, so
  // saving can't silently overwrite it.
  const weeklyRows = weeklyVersions(versionRows);
  const { base, plannedFrom, defaultValidFrom } = pickEditorBase(
    weeklyRows,
    todayKey,
    nextMonday(todayKey),
  );
  const basePattern = (base?.pattern as SchedulePattern | undefined) ?? null;
  const initialForm = patternToFormState(basePattern);
  const classifiedRows = classifyScheduleVersions(weeklyRows, todayKey);

  // Best-effort: the creator's display name only resolves when they're also
  // an employee in this organization (managers who are also staff).
  const creatorIds = [...new Set(weeklyRows.map((row) => row.created_by))];
  const { data: creatorRows } =
    creatorIds.length === 0
      ? { data: [] }
      : await supabase
          .from("employees")
          .select("user_id, display_name")
          .eq("organization_id", context.membership.organizationId)
          .in("user_id", creatorIds);
  const creatorNames = new Map(
    (creatorRows ?? [])
      .filter((row) => row.user_id !== null)
      .map((row) => [row.user_id as string, row.display_name]),
  );

  const boundAction = setScheduleAction.bind(null, employee.id);

  const history = HISTORY_GROUPS.flatMap(({ statuses, heading }) => {
    const rows = classifiedRows.filter((row) => statuses.includes(row.status));
    if (rows.length === 0) return [];
    return [
      <Section key={heading} header={t(heading)}>
        {rows.map((row) => {
          const hours = formatWeeklyHours(
            weeklyMinutes(patternToFormState(row.pattern as SchedulePattern)),
          );
          const creatorName = creatorNames.get(row.created_by);
          return (
            <Row
              key={row.id}
              wrap
              title={t(
                row.status === "replaced"
                  ? "schedule.historyRowReplaced"
                  : "schedule.historyRow",
                {
                  date: formatBrusselsDate(new Date(`${row.valid_from}T12:00:00Z`)),
                  hours,
                },
              )}
              subtitle={
                creatorName
                  ? t("schedule.historyCreatedBy", { name: creatorName })
                  : undefined
              }
            />
          );
        })}
      </Section>,
    ];
  });

  const historyCard =
    history.length > 0 ? (
      <div className={cx(CARD, "flex min-w-0 flex-col gap-6")}>{history}</div>
    ) : null;
  const canPlan = mayPlan(
    { role: context.membership.role, employeeId: context.employeeId },
    { employeeId: employee.id, userId: employee.user_id, role: undefined },
  );

  return (
    <PageContent>
      <NavBar
        title={t("schedule.heading")}
        subtitle={employee.display_name}
        back={{
          // The person's page, which still knows the overview it was opened from.
          href: employeeHref(employee.id, parseEmployeeReturn(await searchParams)),
          label: employee.display_name,
        }}
      />
      <div className="px-gutter pb-10 md:px-gutter-desktop">
        {canPlan ? (
          <ScheduleEditor
            initialForm={initialForm}
            todayKey={todayKey}
            defaultValidFrom={defaultValidFrom}
            plannedFrom={plannedFrom}
            hasVersions={weeklyRows.length > 0}
            weeklyStarts={weeklyRows.map((row) => row.valid_from)}
            changedDays={daysWithChange(versionRows, basePattern?.exceptions)}
            baseExceptions={basePattern?.exceptions}
            history={historyCard}
            action={boundAction}
          />
        ) : (
          <div className="flex flex-col gap-6">
            <Notice tone="info" autoFocus={false}>
              {t("manageEmployee.planLocked")}
            </Notice>
            {historyCard}
          </div>
        )}
      </div>
    </PageContent>
  );
}
