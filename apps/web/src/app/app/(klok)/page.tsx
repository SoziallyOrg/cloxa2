import {
  brusselsDayKey,
  deriveShifts,
  effectiveEvents,
  isForgottenStart,
  type ClockEvent,
  type ClockEventSource,
  type ClockEventType,
  type ShiftState,
} from "@cloxa/domain";
import { scheduleFor } from "@cloxa/db";
import {
  formatBrusselsShortDate,
  formatBrusselsTime,
  t,
  type CatalogKey,
} from "@cloxa/i18n";

import { MapPin } from "lucide-react";
import { redirect } from "next/navigation";

import type { PlannedDay } from "@/components/clock/clock-face";
import { brusselsWeekRange } from "@/components/clock/week-total";
import { ManagerChangeNotices } from "@/components/employee/ManagerChangeNotices";
import { EmployeeHomeContainer } from "@/components/employee/EmployeeHomeContainer";
import type { LatestEvent } from "@/components/employee/EmployeeHome";
import { KlokTopBar } from "@/components/employee/roles";
import { SitePicker } from "@/components/clock/SitePicker";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageContent } from "@/components/ui/PageContent";
import { previewHold } from "@/lib/preview";
import { requireEmployeeArea } from "@/lib/auth/context";
import { nowMs } from "@/lib/clock/now";
import {
  canOpenSitePicker,
  clockingSiteId,
  SITE_PICKER_PARAM,
  SITE_PICKER_VALUE,
} from "@/lib/clock/site-choice";
import { readChosenSiteId } from "@/lib/clock/site-cookie";
import { loadClockingSitesOnce, loadMyStatusOnce } from "@/lib/clock/request-reads";
import { statusForEmployee } from "@/lib/clock/status";
import { loadEnabledModules } from "@/lib/modules/load";
import { loadManagerChanges } from "@/lib/employee/manager-changes-load";
import { nightLookbackStart } from "@/lib/manage/timeline";
import { thisWeekRange } from "@/lib/schedule/week-range";
import { blocksForOpenShift } from "@/lib/schedule/open-shift";
import { createClient } from "@/lib/supabase/server";

import { chooseSiteAction } from "../actions";
import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle("bottomNav.clock");

const RECENT_EVENTS_WINDOW_MS = 3 * 24 * 3600 * 1000;
const DAY_MS = 24 * 3600 * 1000;
const LATEST_EVENTS = 5;
const EVENT_COLUMNS =
  "id, type, occurred_at, employee_id, site_id, source, supersedes_event_id, correction_id, offline";

const EVENT_LABEL: Partial<Record<ClockEventType, CatalogKey>> = {
  clock_in: "correctionForm.eventTypeClockIn",
  clock_out: "correctionForm.eventTypeClockOut",
  break_start: "correctionForm.eventTypeBreakStart",
  break_end: "correctionForm.eventTypeBreakEnd",
};

/**
 * Klok is the hero page, so no large title. The status block draws the logo
 * and the role switch itself (see `KlokTopBar`); the account is the Ik tab.
 *
 * `data-clock-screen` tells `public/sw.js` that this answer really holds the
 * clock, before it takes the place of the copy for a moment without internet.
 */
function KlokFrame({ children }: { children: React.ReactNode }) {
  return (
    <PageContent className="flex flex-1 flex-col">
      {/* No refresh control: the clock is live, and Klok keeps one obvious action. */}
      <div data-clock-screen="" className="flex flex-1 flex-col">
        {children}
      </div>
    </PageContent>
  );
}

export default async function EmployeeAppPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Layouts don't re-run on client navigation, so every page checks too.
  const context = await requireEmployeeArea();
  await previewHold();
  const supabase = await createClient();
  const now = nowMs();

  const [sites, statusRows, params] = await Promise.all([
    loadClockingSitesOnce(context.employeeId),
    loadMyStatusOnce(),
    searchParams,
  ]);

  if (sites.length === 0) {
    return (
      <KlokFrame>
        <KlokTopBar onForest={false} />
        <h1 className="sr-only">{t("app.heading")}</h1>
        <div className="flex flex-1 flex-col justify-center">
          <EmptyState
            icon={MapPin}
            title={t("sitePicker.noneTitle")}
            body={t("sitePicker.none")}
          />
        </div>
      </KlokFrame>
    );
  }

  const status = statusForEmployee(statusRows, context.employeeId);
  const initialShiftState: ShiftState =
    (status?.state as ShiftState | undefined) ?? "off";
  const siteId = clockingSiteId({
    siteIds: sites.map((site) => site.id),
    state: initialShiftState,
    openShiftSiteId: status?.last_event_site_id ?? null,
    chosenSiteId: sites.length > 1 ? await readChosenSiteId() : null,
  });

  // "Andere locatie": the picker on demand, never mid-shift. A stale link
  // (another tab, or the shift started since) just shows Klok, which says why.
  const pickerRequested = params[SITE_PICKER_PARAM] === SITE_PICKER_VALUE;
  if (pickerRequested && !canOpenSitePicker(sites.length, initialShiftState)) {
    redirect("/app");
  }

  if (siteId === null || pickerRequested) {
    return (
      <PageContent>
        <KlokTopBar onForest={false} />
        <div data-clock-screen="">
          <SitePicker sites={sites} currentSiteId={siteId} action={chooseSiteAction} />
        </div>
      </PageContent>
    );
  }

  const [eventsResult, askWorkLocation, managerChanges] = await Promise.all([
    supabase
      .from("clock_events")
      .select(EVENT_COLUMNS)
      .eq("organization_id", context.membership.organizationId)
      .eq("employee_id", context.employeeId)
      // Three days back, or the start of this week (a day earlier for a night
      // shift) when that is further: the week totals need the whole week.
      .gte(
        "occurred_at",
        new Date(
          Math.min(
            now - RECENT_EVENTS_WINDOW_MS,
            brusselsWeekRange(now).start - DAY_MS,
          ),
        ).toISOString(),
      )
      .order("occurred_at"),
    // Telework asks where at "Start werk". A module never blocks clocking:
    // when this read fails, the question is simply left out.
    loadEnabledModules(supabase, context.membership.organizationId).then(
      (enabled) => enabled.some(({ module }) => module.id === "telework"),
      () => false,
    ),
    // What a manager changed in this person's hours: the notice above the clock.
    // Read here, not in the layout, so the other tabs don't pay for it.
    loadManagerChanges(
      supabase,
      context.membership.organizationId,
      context.employeeId,
      now,
    ),
  ]);
  const { data: windowRows, error: eventsError } = eventsResult;
  if (eventsError) throw new Error(`clock_events_unavailable:${eventsError.code}`);

  const initialSince =
    status?.open_shift_started_at != null
      ? Date.parse(status.open_shift_started_at)
      : null;

  // A shift left open for days is older than the window above, but the
  // database still sees the person clocked in: load it from its start.
  let eventRows = windowRows;
  const windowStart = Math.min(
    now - RECENT_EVENTS_WINDOW_MS,
    brusselsWeekRange(now).start - DAY_MS,
  );
  if (initialSince !== null && initialSince < windowStart) {
    const { data: olderRows, error: olderError } = await supabase
      .from("clock_events")
      .select(EVENT_COLUMNS)
      .eq("organization_id", context.membership.organizationId)
      .eq("employee_id", context.employeeId)
      .gte("occurred_at", new Date(initialSince).toISOString())
      .lt("occurred_at", new Date(windowStart).toISOString())
      .order("occurred_at");
    if (olderError) throw new Error(`clock_events_unavailable:${olderError.code}`);
    eventRows = [...olderRows, ...windowRows];
  }
  const earlierOpenShiftSince =
    // Not for a night shift that simply started yesterday evening.
    initialSince !== null && isForgottenStart(initialSince, now)
      ? `${formatBrusselsShortDate(new Date(initialSince))} ${formatBrusselsTime(new Date(initialSince))}`
      : null;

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
  const shifts = deriveShifts(effectiveEvents(events));
  const todayKey = brusselsDayKey(now);
  const effective = effectiveEvents(events);
  // The open one whatever its age (its breaks), and what started today: a night
  // shift that ended this morning belongs to yesterday, like on the kiosk.
  const todayShifts = shifts.filter(
    (shift) => shift.open || brusselsDayKey(shift.start) === todayKey,
  );

  // From yesterday on: a night shift started 21:30 belongs to yesterday's
  // block (21:30–06:00), and that is the plan its progress track measures.
  const lookbackKey = brusselsDayKey(nightLookbackStart(todayKey));
  const weekRange = thisWeekRange(todayKey);
  const allScheduleRows = await scheduleFor(supabase, {
    employeeId: context.employeeId,
    from: weekRange.from < lookbackKey ? weekRange.from : lookbackKey,
    to: weekRange.to > todayKey ? weekRange.to : todayKey,
  });
  const scheduleRows = allScheduleRows.filter(
    (row) => row.day >= lookbackKey && row.day <= todayKey,
  );
  const weekRows = allScheduleRows.filter(
    (row) => row.day >= weekRange.from && row.day <= weekRange.to,
  );
  const scheduleToday =
    initialSince === null
      ? scheduleRows.filter(
          (row) => brusselsDayKey(Date.parse(row.start_at)) === todayKey,
        )
      : blocksForOpenShift(
          initialSince,
          scheduleRows.map((row) => ({
            ...row,
            start: Date.parse(row.start_at),
            end: Date.parse(row.end_at),
          })),
        );
  const planned: PlannedDay | null =
    scheduleToday.length === 0
      ? null
      : {
          start: Math.min(...scheduleToday.map((row) => Date.parse(row.start_at))),
          end: Math.max(...scheduleToday.map((row) => Date.parse(row.end_at))),
          netMs: scheduleToday.reduce(
            (sum, row) => sum + Date.parse(row.end_at) - Date.parse(row.start_at),
            0,
          ),
          range: scheduleToday
            .map(
              (row) =>
                `${formatBrusselsTime(new Date(row.start_at))}–${formatBrusselsTime(new Date(row.end_at))}`,
            )
            .join(", "),
        };

  // Indicative week figures and the latest registrations (desktop column).
  const { start: weekStart, end: weekEnd } = brusselsWeekRange(now);
  const closedWorkedMs = shifts
    .filter((shift) => !shift.open && shift.start >= weekStart && shift.start < weekEnd)
    .reduce((sum, shift) => sum + shift.netMs, 0);
  const plannedWeekMs = weekRows.reduce(
    (sum, row) => sum + Date.parse(row.end_at) - Date.parse(row.start_at),
    0,
  );
  const latest: LatestEvent[] = effective
    .filter((event) => EVENT_LABEL[event.type] !== undefined)
    .slice(-LATEST_EVENTS)
    .reverse()
    .map((event) => ({
      key: event.id,
      label: t(EVENT_LABEL[event.type]!),
      when:
        brusselsDayKey(event.occurredAt) === todayKey
          ? formatBrusselsTime(new Date(event.occurredAt))
          : `${formatBrusselsShortDate(new Date(event.occurredAt))} ${formatBrusselsTime(new Date(event.occurredAt))}`,
    }));

  return (
    <KlokFrame>
      <EmployeeHomeContainer
        employeeId={context.employeeId}
        initialShiftState={initialShiftState}
        initialSince={initialSince}
        initialNow={now}
        todayShifts={todayShifts}
        planned={planned}
        siteName={
          sites.length > 1
            ? (sites.find((site) => site.id === siteId)?.name ?? null)
            : null
        }
        week={{ closedWorkedMs, plannedMs: weekRows.length > 0 ? plannedWeekMs : null }}
        latest={latest}
        siteId={siteId}
        askWorkLocation={askWorkLocation}
        earlierOpenShiftSince={earlierOpenShiftSince}
        news={
          <ManagerChangeNotices
            employeeId={context.employeeId}
            changes={managerChanges}
          />
        }
      />
    </KlokFrame>
  );
}
