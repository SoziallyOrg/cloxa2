import { notFound } from "next/navigation";

import { scheduleFor, type SchedulePattern } from "@cloxa/db";
import { brusselsDayKey } from "@cloxa/domain";
import {
  formatBrusselsDate,
  formatBrusselsShortDate,
  formatBrusselsTime,
  t,
} from "@cloxa/i18n";

import { DataHead, DataTable, Td, Th, Tr } from "@/components/ui/DataTable";
import { NavBar } from "@/components/ui/NavBar";
import { CARD } from "@/components/ui/page-columns";
import { PageContent } from "@/components/ui/PageContent";
import { PrintButton } from "@/components/ui/PrintButton";
import { cx } from "@/components/ui/cx";
import { requireManager } from "@/lib/auth/context";
import { nowMs } from "@/lib/clock/now";
import { pageTitle } from "@/lib/page-title";
import { previewHold } from "@/lib/preview";
import { noticeDays, versionLines } from "@/lib/schedule/notice";
import { upcomingWeeks, weekRangeLabel } from "@/lib/schedule/week-range";
import { createClient } from "@/lib/supabase/server";

export const metadata = pageTitle("scheduleNotice.heading");

/** "08:00–12:00, 13:00–16:00": a line may end between two blocks, never inside one. */
function Hours({ value }: { value: string }) {
  return value.split(", ").map((part, index, all) => (
    <span key={index}>
      <span className="whitespace-nowrap">
        {part}
        {index < all.length - 1 ? "," : ""}
      </span>{" "}
    </span>
  ));
}

const noon = (key: string) => new Date(`${key}T12:00:00Z`);

/**
 * One person's schedule to print: the coming four weeks day by day, and every version
 * that was ever saved with its planned hours and the moment it was saved. For who has
 * no login, and to show what was announced and when (docs/legal-notes.md §1.2).
 */
export default async function ScheduleNoticePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const context = await requireManager();
  await previewHold();
  const { id } = await params;
  const supabase = await createClient();
  const organizationId = context.membership.organizationId;

  const { data: employee, error: employeeError } = await supabase
    .from("employees")
    .select("id, display_name")
    .eq("organization_id", organizationId)
    .eq("id", id)
    .maybeSingle();
  if (employeeError) throw new Error(`employee_unavailable:${employeeError.code}`);
  if (!employee) notFound();

  const now = nowMs();
  const todayKey = brusselsDayKey(now);
  const weeks = upcomingWeeks(todayKey);
  const [rows, { data: versions, error: versionsError }] = await Promise.all([
    scheduleFor(supabase, {
      employeeId: employee.id,
      from: weeks[0]!.from,
      to: weeks.at(-1)!.to,
    }),
    supabase
      .from("schedules")
      .select("id, version, valid_from, pattern, day_change, created_at")
      .eq("organization_id", organizationId)
      .eq("employee_id", employee.id)
      .order("version", { ascending: false }),
  ]);
  if (versionsError) throw new Error(`schedules_unavailable:${versionsError.code}`);

  const history = versions.map((version) => {
    const saved = new Date(version.created_at);
    return {
      id: version.id,
      saved: `${formatBrusselsDate(saved)} ${formatBrusselsTime(saved)}`,
      applies: t(version.day_change ? "scheduleNotice.onlyOn" : "scheduleNotice.from", {
        date: formatBrusselsDate(noon(version.valid_from)),
      }),
      lines: versionLines({ ...version, pattern: version.pattern as SchedulePattern }),
    };
  });

  return (
    <PageContent>
      <NavBar
        title={t("scheduleNotice.heading")}
        subtitle={employee.display_name}
        back={{
          href: `/manage/medewerker/${employee.id}`,
          label: employee.display_name,
        }}
      />
      <div className="flex flex-col gap-7 px-gutter pb-10 md:px-gutter-desktop">
        <div className="flex flex-wrap items-center justify-between gap-4 print:hidden">
          <p className="max-w-readable text-body text-ink-2">
            {t("scheduleNotice.intro")}
          </p>
          <PrintButton label={t("scheduleNotice.print")} />
        </div>
        <p className="text-subhead text-ink-2">
          {context.membership.organizationName} ·{" "}
          {t("scheduleNotice.madeOn", { date: formatBrusselsDate(new Date(now)) })}
        </p>

        <section className="@container flex flex-col gap-3">
          <h2 className="text-section">{t("scheduleNotice.weeksHeading")}</h2>
          <div className="grid gap-4 @[42rem]:grid-cols-2 @[72rem]:grid-cols-4 print:grid-cols-2">
            {weeks.map((week) => (
              <div key={week.from} className={cx(CARD, "break-inside-avoid")}>
                <h3 className="text-headline">{weekRangeLabel(week.from, todayKey)}</h3>
                <dl className="mt-2 flex flex-col [&>div~div]:border-t [&>div~div]:border-line">
                  {noticeDays(week, rows).map((day) => (
                    <div
                      key={day.key}
                      className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 py-2"
                    >
                      <dt className="text-subhead text-ink-2">
                        {formatBrusselsShortDate(noon(day.key))}
                      </dt>
                      <dd className="text-callout tabular-nums">
                        <Hours value={day.hours} />
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </div>
        </section>

        <section className="flex flex-col gap-3">
          <h2 className="text-section">{t("scheduleNotice.historyHeading")}</h2>
          <p className="max-w-readable text-subhead text-ink-2">
            {t("scheduleNotice.historyIntro")}
          </p>
          {history.length === 0 ? (
            <p className="text-body">{t("scheduleNotice.empty")}</p>
          ) : (
            <>
              {/* A phone has no room for three columns; paper has. */}
              <ul className={cx(CARD, "flex flex-col gap-4 md:hidden print:hidden")}>
                {history.map((version) => (
                  <li key={version.id}>
                    <p className="text-callout font-semibold">{version.applies}</p>
                    {version.lines.map((line) => (
                      <p key={line} className="text-callout tabular-nums">
                        <Hours value={line} />
                      </p>
                    ))}
                    <p className="text-subhead text-ink-2">
                      {t("scheduleNotice.savedOn", { date: version.saved })}
                    </p>
                  </li>
                ))}
              </ul>
              <div className="hidden md:block print:block">
                <DataTable label={t("scheduleNotice.historyHeading")}>
                  <DataHead>
                    <Th>{t("scheduleNotice.savedColumn")}</Th>
                    <Th>{t("scheduleNotice.appliesColumn")}</Th>
                    <Th>{t("scheduleNotice.hoursColumn")}</Th>
                  </DataHead>
                  <tbody>
                    {history.map((version) => (
                      <Tr key={version.id}>
                        <Td className="tabular-nums">{version.saved}</Td>
                        <Td>{version.applies}</Td>
                        <Td className="tabular-nums">
                          {version.lines.map((line) => (
                            <span key={line} className="block">
                              <Hours value={line} />
                            </span>
                          ))}
                        </Td>
                      </Tr>
                    ))}
                  </tbody>
                </DataTable>
              </div>
            </>
          )}
        </section>
      </div>
    </PageContent>
  );
}
