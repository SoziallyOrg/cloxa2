import {
  brusselsDayKey,
  effectiveEvents,
  type ClockEvent,
  type ClockEventSource,
  type ClockEventType,
} from "@cloxa/domain";
import { brusselsLocalToInstant, t } from "@cloxa/i18n";

import { MapPin } from "lucide-react";

import { Notice } from "@/components/ui/Notice";
import { CorrectionForm } from "@/components/employee/CorrectionForm";
import { EmptyState } from "@/components/ui/EmptyState";
import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import { addDays, correctionDays } from "@/lib/corrections/days";
import { loadManagerChange } from "@/lib/employee/manager-changes-load";
import { reverseOfManagerChange } from "@/lib/employee/manager-change-reverse";
import {
  OBJECTION_PARAM,
  objectionReason,
  parseObjectionId,
} from "@/lib/employee/manager-changes";
import { loadCorrectionWindowDays } from "@/lib/corrections/window";
import { requireEmployeeArea } from "@/lib/auth/context";
import { nowMs } from "@/lib/clock/now";
import { readChosenSiteId } from "@/lib/clock/site-cookie";
import { previewHold } from "@/lib/preview";
import { hoursWeekHref } from "@/lib/schedule/week-range";
import { createClient } from "@/lib/supabase/server";

import { submitCorrectionAction } from "../actions";
import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle("correctionForm.step1Title");

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const first = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

export default async function NewCorrectionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await requireEmployeeArea();
  await previewHold();
  const params = await searchParams;
  const now = nowMs();
  const supabase = await createClient();

  // From "Klopt niet" on a manager's change: one of this employee's own (RLS and
  // the employee filter); anything else is ignored. It sets the day and starts
  // the reason, so the manager sees what the question is about.
  const objectionId = parseObjectionId(params[OBJECTION_PARAM]);
  const objectionDetail =
    objectionId === null
      ? null
      : await loadManagerChange(
          supabase,
          context.membership.organizationId,
          context.employeeId,
          objectionId,
        );
  const objection = objectionDetail?.change ?? null;

  // From "Klopt er iets niet?": the day, and the shift, the question is about.
  const datumRaw = first(params.datum);
  const preselected =
    datumRaw && DATE_PATTERN.test(datumRaw) ? datumRaw : (objection?.dayKey ?? null);
  const dienstRaw = first(params.dienst);
  const parsedDienst = dienstRaw ? Date.parse(dienstRaw) : Number.NaN;
  const shiftStart = Number.isFinite(parsedDienst) ? parsedDienst : null;
  // From "Stop nu en geef eindtijd door": the clock-out that was just recorded.
  const targetRaw = first(params.target);
  const forgottenTarget =
    targetRaw && UUID_PATTERN.test(targetRaw) ? targetRaw.toLowerCase() : null;

  // Back to where the question started: Klok (the notice), a day in Uren, or the Vragen list.
  const back =
    objection !== null
      ? { href: "/app", label: t("bottomNav.clock") }
      : preselected !== null
        ? { href: hoursWeekHref(preselected), label: t("hours.heading") }
        : { href: "/app/vragen", label: t("questions.heading") };

  const { data: assignments, error: assignmentsError } = await supabase
    .from("site_assignments")
    .select("site_id")
    .eq("employee_id", context.employeeId);
  if (assignmentsError) {
    throw new Error(`site_assignments_unavailable:${assignmentsError.code}`);
  }
  const siteIds = assignments.map((row) => row.site_id);

  const { data: sites, error: sitesError } =
    siteIds.length === 0
      ? { data: [], error: null }
      : await supabase.from("sites").select("id").in("id", siteIds).eq("active", true);
  if (sitesError) throw new Error(`sites_unavailable:${sitesError.code}`);

  const chosen = sites.length > 1 ? await readChosenSiteId() : null;
  const siteId =
    sites.length === 1
      ? sites[0]!.id
      : (sites.find((site) => site.id === chosen)?.id ?? sites[0]?.id ?? null);

  if (siteId === null) {
    return (
      <PageContent className="flex flex-1 flex-col">
        <NavBar title={t("correctionForm.step1Title")} back={back} />
        <div className="flex flex-1 flex-col justify-center pb-10">
          <EmptyState
            icon={MapPin}
            title={t("sitePicker.noneTitle")}
            body={t("sitePicker.none")}
          />
        </div>
      </PageContent>
    );
  }

  // The listed days plus a day's buffer on each side, so a shift that started
  // the evening before (an overnight break, say) still derives correctly.
  const windowDays = await loadCorrectionWindowDays(
    supabase,
    context.membership.organizationId,
  );
  const oldestDay = [addDays(brusselsDayKey(now), -(windowDays - 1)), preselected]
    .filter((day): day is string => day !== null)
    .sort()[0]!;
  const dayStart = brusselsLocalToInstant(addDays(oldestDay, -1), "00:00").getTime();
  const dayEnd = now + 24 * 3600 * 1000;

  const { data: eventRows, error: eventsError } = await supabase
    .from("clock_events")
    .select(
      "id, type, occurred_at, employee_id, site_id, source, supersedes_event_id, correction_id, offline",
    )
    .eq("employee_id", context.employeeId)
    .gte("occurred_at", new Date(dayStart).toISOString())
    .lt("occurred_at", new Date(dayEnd).toISOString())
    .order("occurred_at");
  if (eventsError) throw new Error(`clock_events_unavailable:${eventsError.code}`);

  const events: ClockEvent[] = eventRows.map((row) => ({
    id: row.id,
    type: row.type as ClockEventType,
    occurredAt: Date.parse(row.occurred_at),
    employeeId: row.employee_id,
    siteId: row.site_id,
    source: row.source as ClockEventSource,
    ...(row.supersedes_event_id ? { supersedesEventId: row.supersedes_event_id } : {}),
    ...(row.correction_id ? { correctionId: row.correction_id } : {}),
    ...(row.offline ? { offline: true } : {}),
  }));

  const days = correctionDays({
    events: effectiveEvents(events),
    now,
    preselected,
    shiftStart,
    windowDays,
  });

  // Forgotten clock-out: start at "adjust" on that event, and only accept a time
  // after the shift's other registrations (when it is really one of this shift's).
  const forgottenDay =
    forgottenTarget !== null && preselected !== null && shiftStart !== null
      ? days.find((day) => day.key === preselected)
      : undefined;
  const forgotten = forgottenDay?.targets.find(
    (target) => target.id === forgottenTarget && target.type === "clock_out",
  );
  const lastOther = forgotten
    ? Math.max(
        ...forgottenDay!.targets
          .filter((target) => target.id !== forgotten.id)
          .map((target) => Date.parse(target.occurredAtIso)),
      )
    : null;

  // "Klopt niet" is one tap: the question that undoes the manager's change, on the
  // summary step with the reason started. When it cannot be built from this
  // change, the form starts at the first step with only the day and reason.
  const reverse =
    objectionDetail !== null && objectionDetail.oldEvents !== null
      ? reverseOfManagerChange({
          kind: objectionDetail.kind,
          oldEvents: objectionDetail.oldEvents,
          newEvents: objectionDetail.newEvents,
          days,
        })
      : null;

  // The forgotten clock-out starts at "adjust"; a "Klopt niet" starts the reason.
  const initial = {
    ...(forgotten
      ? {
          kind: "adjust" as const,
          step: 2 as const,
          date: preselected!,
          targetEventId: forgotten.id,
        }
      : {}),
    ...(reverse ?? {}),
    ...(objection ? { reason: objectionReason(objection) } : {}),
  };

  return (
    <CorrectionForm
      siteId={siteId}
      {...(Object.keys(initial).length > 0 ? { initial } : {})}
      {...(forgotten && lastOther !== null && Number.isFinite(lastOther)
        ? {
            notBefore: {
              targetEventId: forgotten.id,
              iso: new Date(lastOther).toISOString(),
            },
          }
        : {})}
      {...(objection
        ? {
            notice: (
              <Notice tone="info" autoFocus={false}>
                {t("managerChange.formNotice")}
              </Notice>
            ),
          }
        : {})}
      days={days}
      preselectedDate={preselected}
      back={back}
      submitAction={submitCorrectionAction}
    />
  );
}
