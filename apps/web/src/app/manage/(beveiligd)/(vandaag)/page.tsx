import { Suspense } from "react";

import {
  brusselsDayKey,
  deriveShifts,
  effectiveEvents,
  isForgottenStart,
  shiftsOfToday,
  workedMs,
  type ClockEvent,
  type ClockEventSource,
  type ClockEventType,
  type Shift,
} from "@cloxa/domain";
import {
  brusselsLocalToInstant,
  formatBrusselsLongDay,
  formatBrusselsShortDate,
  formatBrusselsTime,
  t,
  type CatalogKey,
} from "@cloxa/i18n";

import { DEFAULT_RING_MS, formatBarTime } from "@/components/clock/clock-bar";
import { formatDurationMs } from "@/components/clock/format";
import { formatShiftRange } from "@/components/clock/shift-row";
import { brusselsWeekRange } from "@/components/clock/week-total";
import { PendingRequestCards } from "@/components/manage/PendingRequestCards";
import {
  RequestsPanelButton,
  RequestsPanelProvider,
} from "@/components/manage/RequestsPanelState";
import { SiteFilter } from "@/components/manage/SiteFilter";
import { TodayBoard } from "@/components/manage/TodayBoard";
import { TodayFilters } from "@/components/manage/TodayFilters";
import type { PersonBlock, TodayPerson } from "@/components/manage/today-types";
import { ArrivalNotice } from "@/components/ui/ArrivalNotice";
import { SkeletonPanel, SkeletonRegion } from "@/components/ui/Skeleton";
import { NavBar, NavBarButton } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import { PartBoundary } from "@/components/ui/PartBoundary";
import { ListNav } from "@/components/ui/ListToolbar";
import { requireManager } from "@/lib/auth/context";
import { nowMs } from "@/lib/clock/now";
import { addDays } from "@/lib/corrections/days";
import { loadCorrectionWindowDays } from "@/lib/corrections/window";
import {
  attentionByEmployee,
  buildAttention,
  REVIEW_DAYS,
  type AttentionItem,
  type ClosedShiftStatus,
  type OfflineEvent,
  type OpenShiftStatus,
  type ScheduledStart,
} from "@/lib/manage/attention";
import { loadBoardEventRows } from "@/lib/manage/board-events";
import { GROUP_LABEL_KEY } from "@/lib/manage/labels";
import { loadPendingCount } from "@/lib/manage/pending-count";
import {
  hasLiveAttention,
  matchesTodayFilter,
  statusGroup,
  todayCounts,
  trackTone,
  type TodayFilter,
} from "@/lib/manage/today-board";
import {
  boardWindow,
  nightLookbackStart,
  nowPct,
  timelineRow,
  timelineWindow,
  windowTicks,
  type PlannedBlock,
} from "@/lib/manage/timeline";
import {
  blocksForOpenShift,
  plannedEndForClosedShift,
  plannedEndForOpenShift,
} from "@/lib/schedule/open-shift";
import { loadTargetRoles, mayCorrect } from "@/lib/manage/correct-access";
import { mayPlan } from "@/lib/manage/plan-access";
import {
  correctedEmployeeId,
  correctionHref,
  employeeHref,
} from "@/lib/manage/correction-link";
import { TODAY_SPEC, type OverviewState } from "@/lib/manage/overviews";
import { loadSitesByEmployee } from "@/lib/manage/site-assignments";
import { parseListParams } from "@/lib/list/filter-state";
import { previewHold } from "@/lib/preview";
import { loadSchedules } from "@/lib/schedule/batch";
import { allPages, allPagesSince, PAGE_SIZE } from "@/lib/supabase/paginate";
import { createClient } from "@/lib/supabase/server";

import { approveCorrectionAction, rejectCorrectionAction } from "../vragen/actions";
import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle("manageToday.heading");

const DAY_MS = 24 * 3600 * 1000;
// Wide enough to still catch a shift forgotten open from the previous
// Brussels day, without loading unbounded history.
const EVENTS_LOOKBACK_MS = 3 * DAY_MS;
// An offline event may be backdated up to 72 hours (ADR 006): bounds the
// offline read on `occurred_at` too, so it stays a small index range.
const OFFLINE_BACKDATE_MS = 72 * 3600 * 1000;
const PANEL_REQUESTS = 20;

const time = (at: number) => formatBrusselsTime(new Date(at));

const EVENT_LABEL_KEY: Partial<Record<ClockEventType, CatalogKey>> = {
  clock_in: "manageToday.eventClockIn",
  clock_out: "manageToday.eventClockOut",
  break_start: "manageToday.eventBreakStart",
  break_end: "manageToday.eventBreakEnd",
};

const SOURCE_LABEL_KEY = {
  app: "manageToday.sourceApp",
  kiosk: "manageToday.sourceKiosk",
  mobile: "manageToday.sourceMobile",
  correction: "manageToday.sourceCorrection",
} as const;

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

/** "Stop ontbreekt sinds ma 28 sep 08:00". */
const stopMissingSince = (start: number) =>
  t("manage.stopMissingSince", {
    date: formatBrusselsShortDate(new Date(start)),
    time: time(start),
  });

interface NoteContext {
  scheduledStart: ScheduledStart | undefined;
  offlineEvents: readonly OfflineEvent[];
  today: string;
  now: number;
}

/** One short line for one "aandacht nodig" item, in plain words. */
function noteFor(item: AttentionItem, context: NoteContext): string {
  switch (item.reason) {
    case "forgotClockOut":
      if (item.plannedEnd !== undefined) {
        return t("manage.noteForgotPlanned", { time: time(item.plannedEnd) });
      }
      // Longer than a shift can be: it counts for nothing, so no number here.
      return item.shiftStart !== undefined &&
        isForgottenStart(item.shiftStart, context.now)
        ? stopMissingSince(item.shiftStart)
        : t("manage.noteForgotLong", { value: formatDurationMs(item.durationMs ?? 0) });
    case "reviewShift": {
      const start = item.shiftStart ?? 0;
      const values = {
        date: formatBrusselsShortDate(new Date(start)),
        range: formatShiftRange(start, item.shiftEnd ?? start),
      };
      return item.plannedEnd !== undefined
        ? t("manage.noteReviewPlanned", { ...values, time: time(item.plannedEnd) })
        : t("manage.noteReviewLong", {
            ...values,
            value: formatDurationMs(item.durationMs ?? 0),
          });
    }
    case "longBreak":
      return t("manage.noteLongBreak");
    case "notStarted":
      return t("manage.noteNotStarted", {
        time: time(context.scheduledStart?.startAt ?? context.now),
      });
    case "offlineDelayed": {
      const delay = context.offlineEvents
        .filter(
          (event) =>
            event.employeeId === item.employeeId &&
            brusselsDayKey(event.serverAt) === context.today,
        )
        .reduce(
          (longest, event) => Math.max(longest, event.serverAt - event.occurredAt),
          0,
        );
      return t("manage.noteOfflineLate", { delay: formatDurationMs(delay) });
    }
    case "offlineWeekly":
      return t("manage.noteOfflineWeekly", { count: item.count ?? 0 });
    default:
      return "";
  }
}

/** The same note for a timeline row: a long shift to check only names its day. */
function shortNoteFor(item: AttentionItem, context: NoteContext): string {
  return item.reason === "reviewShift"
    ? t("manage.noteReviewShort", {
        date: formatBrusselsShortDate(new Date(item.shiftStart ?? 0)),
      })
    : noteFor(item, context);
}

/** Looking is enough for patterns; a forgotten or missing clock-in needs a fix. */
function actionFor(item: AttentionItem): string {
  return item.reason === "forgotClockOut" || item.reason === "notStarted"
    ? t("manage.fix")
    : t("manage.viewAction");
}

export default async function ManagePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Layouts don't re-run on client navigation, so every page checks too.
  const context = await requireManager();
  await previewHold();
  const supabase = await createClient();
  // A manager of several organizations can read all of them through RLS:
  // every query is scoped to the active one.
  const organizationId = context.membership.organizationId;
  const now = nowMs();
  const todayKey = brusselsDayKey(now);
  const params = await searchParams;
  const listValues = parseListParams(TODAY_SPEC, params);
  const siteRaw = listValues.site;
  const statusFilter = (listValues.toon ?? null) as TodayFilter | null;
  const correctedId = correctedEmployeeId(params.gecorrigeerd);

  // Everything that only needs the organization starts together: the pending
  // count and correction window (the same cached count as the frame's badge).
  // The panel's oldest few requests (Aanvragen has the rest) stream in later,
  // from their own component.
  const [
    { data: siteRows, error: sitesError },
    employeeRows,
    sitesByEmployee,
    pending,
    correctionWindowDays,
  ] = await Promise.all([
    supabase
      .from("sites")
      .select("id, name")
      .eq("organization_id", organizationId)
      .eq("active", true)
      .order("name"),
    allPages<{ id: string; display_name: string; user_id: string | null }>(
      "employees",
      (from, to) =>
        supabase
          .from("employees")
          .select("id, display_name, user_id")
          .eq("organization_id", organizationId)
          .eq("active", true)
          .order("display_name")
          .order("id")
          .range(from, to),
    ),
    loadSitesByEmployee(supabase, organizationId),
    loadPendingCount(organizationId),
    loadCorrectionWindowDays(supabase, organizationId),
  ]);
  if (sitesError) throw new Error(`sites_unavailable:${sitesError.code}`);
  if (pending.errorCode !== null) {
    throw new Error(`correction_requests_unavailable:${pending.errorCode}`);
  }
  const pendingCount = pending.count;
  // The oldest day a manager's correction is still accepted (the picker's days).
  const oldestCorrectableDay = addDays(todayKey, -(correctionWindowDays - 1));

  const selectedSiteId =
    siteRaw && siteRows.some((site) => site.id === siteRaw) ? siteRaw : null;

  // This list as it is now: where a person's page and a correction lead back to.
  const here = {
    place: "vandaag",
    filters: { ...listValues, site: selectedSiteId },
  } satisfies OverviewState;

  const visibleEmployees = selectedSiteId
    ? employeeRows.filter((employee) =>
        sitesByEmployee.get(employee.id)?.has(selectedSiteId),
      )
    : employeeRows;

  const week = brusselsWeekRange(now);
  const employeeIds = visibleEmployees.map((employee) => employee.id);
  // Closed shifts of the last 7 Brussels days are checked for "Nakijken".
  const reviewSince = brusselsLocalToInstant(
    addDays(todayKey, -(REVIEW_DAYS - 1)),
    "00:00",
  ).getTime();
  // From the day before the "Nakijken" window (an overnight block that
  // started then), which is also before yesterday and the start of the week,
  // to Sunday: the panel's "gepland".
  const scheduleFrom = [
    addDays(todayKey, -REVIEW_DAYS),
    brusselsDayKey(nightLookbackStart(todayKey)),
    brusselsDayKey(week.start),
  ].sort()[0]!;
  const scheduleTo = brusselsDayKey(week.end - 1);

  // Four independent reads once the people are known. Events: everything this
  // week and the last 7 days (all pages), plus the open shift of anyone clocked
  // in since before the window: the database still counts them as clocked in.
  // Offline: this week's offline events by sync time: an event backdated up to
  // 72 hours still counts on the day it arrived (ADR 006). Plan: one batched
  // read. Roles: who may be offered "Correctie toevoegen" (the database
  // enforces it anyway).
  const [eventRows, offlineRows, scheduleByEmployee, targetRoles] = await Promise.all([
    loadBoardEventRows(
      supabase,
      organizationId,
      employeeIds,
      // One day more: a night shift that ends inside the window started before it.
      Math.min(now - EVENTS_LOOKBACK_MS, week.start, reviewSince) - DAY_MS,
    ),
    // No filter on the people: the ids of a large team do not fit in one address.
    allPagesSince<
      "server_at",
      {
        id: string;
        employee_id: string;
        occurred_at: string;
        server_at: string;
        client_captured_at: string | null;
      }
    >("clock_events", "server_at", new Date(week.start).toISOString(), (from, after) =>
      supabase
        .from("clock_events")
        .select("id, employee_id, occurred_at, server_at, client_captured_at")
        .eq("organization_id", organizationId)
        .eq("offline", true)
        .gte("server_at", from)
        .or(after)
        .gte("occurred_at", new Date(week.start - OFFLINE_BACKDATE_MS).toISOString())
        .order("server_at")
        .order("id")
        .limit(PAGE_SIZE),
    ),
    loadSchedules(supabase, {
      organizationId,
      employeeIds,
      from: scheduleFrom,
      to: scheduleTo,
    }),
    loadTargetRoles(
      supabase,
      context.membership.role,
      context.membership.organizationId,
      visibleEmployees.flatMap((employee) =>
        employee.user_id ? [employee.user_id] : [],
      ),
    ),
  ]);
  const employeeNames = new Map(
    visibleEmployees.map((employee) => [employee.id, employee.display_name]),
  );
  const offlineEvents: OfflineEvent[] = offlineRows.flatMap((row) => {
    const employeeName = employeeNames.get(row.employee_id);
    // Somebody of another site, or no longer in service: not on this board.
    if (employeeName === undefined) return [];
    return [
      {
        employeeId: row.employee_id,
        employeeName,
        // The device time: a late offline event stands at the server time (ADR 006).
        occurredAt: Date.parse(row.client_captured_at ?? row.occurred_at),
        serverAt: Date.parse(row.server_at),
      },
    ];
  });

  const eventsByEmployee = new Map<string, ClockEvent[]>();
  for (const row of eventRows) {
    const event: ClockEvent = {
      id: row.id,
      type: row.type as ClockEventType,
      occurredAt: Date.parse(row.occurred_at),
      employeeId: row.employee_id,
      siteId: row.site_id,
      source: row.source as ClockEventSource,
      ...(row.supersedes_event_id
        ? { supersedesEventId: row.supersedes_event_id }
        : {}),
      ...(row.correction_id ? { correctionId: row.correction_id } : {}),
      ...(row.offline ? { offline: true } : {}),
    };
    const list = eventsByEmployee.get(row.employee_id) ?? [];
    list.push(event);
    eventsByEmployee.set(row.employee_id, list);
  }

  const baseWindow = timelineWindow(todayKey);
  // The board is the current state plus today's plan: whatever is open now,
  // and anything worked since the night lookback (18:00 yesterday) when it is
  // still night. Never just "started on today's calendar date".
  const boardSince =
    now < baseWindow.start ? nightLookbackStart(todayKey) : baseWindow.start;
  const openShifts: OpenShiftStatus[] = [];
  const closedShifts: ClosedShiftStatus[] = [];
  const scheduledStarts: ScheduledStart[] = [];
  const clockedInEmployeeIds = new Set<string>();
  const boardShiftsByEmployee = new Map<string, Shift[]>();
  const weekWorkedByEmployee = new Map<string, number>();
  const weekPlannedByEmployee = new Map<string, number>();
  const effectiveByEmployee = new Map<string, readonly ClockEvent[]>();
  const blocksByEmployee = new Map<string, PlannedBlock[]>();

  for (const employee of visibleEmployees) {
    const effective = effectiveEvents(eventsByEmployee.get(employee.id) ?? []);
    effectiveByEmployee.set(employee.id, effective);
    const shifts = deriveShifts(effective);
    const scheduled: PlannedBlock[] = (scheduleByEmployee.get(employee.id) ?? []).map(
      (block) => ({ start: Date.parse(block.start_at), end: Date.parse(block.end_at) }),
    );
    // The board only draws the plan up to today; the rest of the week is just a total.
    const blocks = scheduled.filter((block) => brusselsDayKey(block.start) <= todayKey);
    weekWorkedByEmployee.set(
      employee.id,
      sum(
        shifts
          .filter((shift) => shift.start >= week.start && shift.start < week.end)
          .map((shift) => workedMs(shift, now)),
      ),
    );
    weekPlannedByEmployee.set(
      employee.id,
      sum(
        scheduled
          .filter((block) => block.start >= week.start && block.start < week.end)
          .map((block) => block.end - block.start),
      ),
    );
    const todayBlocks = blocks.filter(
      (block) => brusselsDayKey(block.start) === todayKey,
    );
    const boardShifts = shifts.filter(
      (shift) =>
        brusselsDayKey(shift.start) === todayKey || (shift.end ?? now) > boardSince,
    );
    boardShiftsByEmployee.set(employee.id, boardShifts);

    const last = shifts.at(-1) ?? null;
    const open = last && last.open ? last : null;
    // Closed shifts for "Nakijken": the rule itself keeps the last 7 days.
    for (const shift of shifts) {
      if (shift.end === null || shift.start < reviewSince) continue;
      closedShifts.push({
        employeeId: employee.id,
        employeeName: employee.display_name,
        start: shift.start,
        end: shift.end,
        netMs: shift.netMs,
        plannedEnd: plannedEndForClosedShift(shift.start, blocks),
        edited: shift.edited,
      });
    }
    // Planned blocks to draw: the ones around the open shift, else what is
    // still ahead or running today (an overnight block from yesterday too).
    blocksByEmployee.set(
      employee.id,
      open
        ? blocksForOpenShift(open.start, blocks)
        : blocks.filter((block) => block.end > boardSince),
    );

    const clockedToday = shifts.some(
      (shift) => brusselsDayKey(shift.start) === todayKey,
    );
    // Someone on last night's shift is working, not "not started".
    if (clockedToday || open) clockedInEmployeeIds.add(employee.id);

    const firstBlock = todayBlocks[0];
    if (firstBlock) {
      scheduledStarts.push({
        employeeId: employee.id,
        employeeName: employee.display_name,
        startAt: firstBlock.start,
      });
    }

    if (open) {
      openShifts.push({
        employeeId: employee.id,
        employeeName: employee.display_name,
        startedAt: open.start,
        openBreakStartedAt: open.openBreak ? (open.breaks.at(-1)?.start ?? null) : null,
        plannedEnd: plannedEndForOpenShift(open.start, blocks),
      });
    }
  }

  const day = boardWindow({
    dayKey: todayKey,
    now,
    shiftStarts: [...boardShiftsByEmployee.values()].flatMap((list) =>
      list.map((shift) => shift.start),
    ),
    planned: [...blocksByEmployee.values()].flat(),
  });

  const attentionItems = buildAttention({
    openShifts,
    closedShifts,
    scheduledStarts,
    clockedInEmployeeIds,
    offlineEvents,
    pendingCorrectionsCount: pendingCount,
    now,
  });
  // Pending requests have their own count on Aanvragen; here only people.
  const attentionByPerson = attentionByEmployee(attentionItems);

  const people: TodayPerson[] = visibleEmployees.map((employee) => {
    const todays = boardShiftsByEmployee.get(employee.id) ?? [];
    const blocks = blocksByEmployee.get(employee.id) ?? [];
    const todayBlocks = (scheduleByEmployee.get(employee.id) ?? [])
      .map((block) => ({
        start: Date.parse(block.start_at),
        end: Date.parse(block.end_at),
      }))
      .filter((block) => brusselsDayKey(block.start) === todayKey);
    const todayFirstStart = scheduledStarts.find(
      (entry) => entry.employeeId === employee.id,
    )?.startAt;
    const open = todays.find((shift) => shift.open);
    const lastToday = todays.at(-1);

    const stopMissing = open !== undefined && isForgottenStart(open.start, now);

    let status: string;
    if (open && stopMissing) {
      status = stopMissingSince(open.start);
    } else if (open?.openBreak) {
      status = t("manageToday.statusBreakSince", {
        time: time(open.breaks.at(-1)?.start ?? open.start),
      });
    } else if (open) {
      status = t("manage.sinceLabel", {
        time:
          brusselsDayKey(open.start) === todayKey
            ? time(open.start)
            : t("manage.yesterdayAt", { time: time(open.start) }),
      });
    } else if (lastToday?.end) {
      status = t("manageToday.statusStoppedAt", { time: time(lastToday.end) });
    } else if (todayFirstStart !== undefined) {
      status = t("manageToday.statusPlannedFrom", { time: time(todayFirstStart) });
    } else {
      status = t("manageToday.statusFree");
    }

    // The track also draws last night's shift; the hours are today's only.
    const net = sum(shiftsOfToday(todays, now).map((shift) => workedMs(shift, now)));
    const personAttention = attentionByPerson.get(employee.id);
    const noteContext: NoteContext = {
      scheduledStart: scheduledStarts.find((entry) => entry.employeeId === employee.id),
      offlineEvents,
      today: todayKey,
      now,
    };
    const viewer = {
      role: context.membership.role,
      employeeId: context.employeeId,
    };
    const target = {
      employeeId: employee.id,
      userId: employee.user_id,
      role: employee.user_id ? targetRoles.get(employee.user_id) : undefined,
    };
    const canCorrect = mayCorrect(viewer, target);
    const canPlan = mayPlan(viewer, target);
    const personHref = employeeHref(employee.id, here);
    // A long closed shift opens the correction on its day, while that day can
    // still be corrected; else the person's page, to look.
    const reviewHref = (item: AttentionItem): string | null => {
      if (item.reason !== "reviewShift" || item.shiftStart === undefined) return null;
      const date = brusselsDayKey(item.shiftStart);
      return canCorrect && date >= oldestCorrectableDay
        ? correctionHref(employee.id, { date, returnTo: "vandaag", origin: here })
        : null;
    };
    const attentionItemsOfPerson = personAttention
      ? personAttention.items.map((item) => ({
          id: item.id,
          label: noteFor(item, noteContext),
          action:
            reviewHref(item) !== null ? t("manage.reviewAction") : actionFor(item),
          fix: item.reason === "forgotClockOut" || item.reason === "notStarted",
          ...(item.reason === "notStarted" && canPlan
            ? { dayOff: { employeeId: employee.id, date: todayKey } }
            : {}),
          // A forgotten clock-out is fixed right there; the rest only looks.
          href:
            item.reason === "forgotClockOut" && canCorrect && open
              ? correctionHref(employee.id, {
                  date: brusselsDayKey(open.start),
                  forgotClockOut: true,
                  returnTo: "vandaag",
                  origin: here,
                })
              : (reviewHref(item) ?? personHref),
        }))
      : [];
    const attentionSummary = personAttention
      ? [
          shortNoteFor(personAttention.primary, noteContext),
          personAttention.extra > 0
            ? t("manage.attentionMore", { count: personAttention.extra })
            : null,
        ]
          .filter(Boolean)
          .join(" ")
      : null;

    const liveAttention = hasLiveAttention(personAttention?.items);
    const group = statusGroup({
      open: open !== undefined,
      onBreak: open?.openBreak ?? false,
    });

    // The ring measures against today's plan, or an 8-hour day without one.
    const plannedToday = sum(todayBlocks.map((block) => block.end - block.start));
    const block: PersonBlock = open
      ? {
          tone: open.openBreak ? "break" : "working",
          title:
            open.openBreak || stopMissing
              ? status
              : t("manageToday.blockWorkingSince", {
                  time:
                    brusselsDayKey(open.start) === todayKey
                      ? time(open.start)
                      : t("manage.yesterdayAt", { time: time(open.start) }),
                }),
          time: stopMissing ? null : formatBarTime(net),
          spoken: stopMissing ? null : formatDurationMs(net),
          progress: Math.min(
            1,
            net / (plannedToday > 0 ? plannedToday : DEFAULT_RING_MS),
          ),
          running: !open.openBreak && !stopMissing,
        }
      : {
          tone: "idle",
          title: status,
          time: net > 0 ? formatBarTime(net) : null,
          spoken: net > 0 ? formatDurationMs(net) : null,
          progress: Math.min(
            1,
            net / (plannedToday > 0 ? plannedToday : DEFAULT_RING_MS),
          ),
          running: false,
        };

    // Today's events (and those of a shift still open from earlier), as written.
    const eventsFrom = Math.min(
      brusselsLocalToInstant(todayKey, "00:00").getTime(),
      open?.start ?? Infinity,
    );
    const todaysEvents = (effectiveByEmployee.get(employee.id) ?? []).filter(
      (event) => event.occurredAt >= eventsFrom,
    );
    const events: TodayPerson["events"][number][] = todaysEvents.flatMap((event) => {
      const labelKey = EVENT_LABEL_KEY[event.type];
      return labelKey
        ? [
            {
              time: time(event.occurredAt),
              label: t("manageToday.eventWithSource", {
                label: t(labelKey),
                source: t(SOURCE_LABEL_KEY[event.source]),
              }),
              muted: false,
            },
          ]
        : [];
    });
    if (
      open &&
      !open.openBreak &&
      !todaysEvents.some((e) => e.type === "break_start")
    ) {
      events.push({
        time: t("common.none"),
        label: t("manageToday.noBreakYet"),
        muted: true,
      });
    }
    const plannedEnd = todayBlocks.at(-1)?.end;
    if (plannedEnd !== undefined) {
      events.push({
        time: time(plannedEnd),
        label: t("manageToday.plannedEnd"),
        muted: true,
      });
    }

    const weekWorked = weekWorkedByEmployee.get(employee.id) ?? 0;
    const weekPlanned = weekPlannedByEmployee.get(employee.id) ?? 0;

    return {
      id: employee.id,
      name: employee.display_name,
      group,
      hasAttention: attentionItemsOfPerson.length > 0,
      tone: trackTone({
        open: open !== undefined,
        hasAttention: liveAttention,
      }),
      track: timelineRow({
        shifts: todays,
        planned: blocks,
        now,
        window: day,
      }),
      hours: net > 0 ? formatBarTime(net) : null,
      hoursSpoken: net > 0 ? formatDurationMs(net) : null,
      status,
      statusWord: t(GROUP_LABEL_KEY[group]),
      attentionSummary,
      attentionItems: attentionItemsOfPerson,
      href: personHref,
      correctHref: canCorrect
        ? correctionHref(employee.id, { returnTo: "vandaag", origin: here })
        : null,
      block,
      events,
      weekWorked: weekWorked > 0 ? formatBarTime(weekWorked) : null,
      weekPlanned: weekPlanned > 0 ? formatBarTime(weekPlanned) : null,
    };
  });

  const correctedName = correctedId
    ? (employeeRows.find((employee) => employee.id === correctedId)?.display_name ??
      null)
    : null;

  const siteName = selectedSiteId
    ? siteRows.find((site) => site.id === selectedSiteId)?.name
    : siteRows.length === 1
      ? siteRows[0]?.name
      : null;
  const subtitle = [formatBrusselsLongDay(new Date(now)), siteName]
    .filter(Boolean)
    .join(" · ");
  // All four numbers come from the same people the filters show.
  const counts = todayCounts(people);
  const shownPeople = people.filter((person) =>
    matchesTodayFilter(person, statusFilter),
  );

  return (
    <PageContent>
      <RequestsPanelProvider>
        <ListNav
          basePath="/manage"
          spec={TODAY_SPEC}
          values={here.filters}
          filterKeys={["toon"]}
        >
          <NavBar
            title={t("manageToday.heading")}
            refresh={{ at: now, autoIntervalMs: 60_000 }}
            subtitle={subtitle}
            trailing={
              <>
                {siteRows.length > 1 ? <SiteFilter sites={siteRows} /> : null}
                <RequestsPanelButton count={pendingCount} />
                <span className="hidden items-center gap-2 md:flex">
                  <NavBarButton href="/manage/meer/exports">
                    {t("manageToday.exportAction")}
                  </NavBarButton>
                  <NavBarButton href="/manage/team?uitnodigen=1" strong>
                    {t("manageTeam.inviteButton")}
                  </NavBarButton>
                </span>
              </>
            }
          />
          <div className="@container flex flex-col gap-5 px-gutter pb-10 md:px-gutter-desktop">
            <div className="flex flex-col gap-3">
              <TodayFilters counts={counts} />
              {statusFilter === "aandacht" ? (
                <p className="px-1 text-subhead text-ink-2">
                  {t("manageToday.attentionHint")}
                </p>
              ) : null}
            </div>
            {correctedName ? (
              <ArrivalNotice param="gecorrigeerd">
                {t("manageCorrection.saved", { name: correctedName })}
              </ArrivalNotice>
            ) : null}
            <TodayBoard
              people={shownPeople}
              allPeople={people}
              siteScoped={selectedSiteId !== null}
              nowPct={nowPct(now, day)}
              ticks={windowTicks(day)}
              nowLabel={time(now)}
              windowLabel={
                brusselsDayKey(day.start) === brusselsDayKey(day.end)
                  ? `${time(day.start)} – ${time(day.end)}`
                  : // The window reaches back into yesterday (an open shift from
                    // then): name both days, or "18:00 – 22:00" reads as 4 hours.
                    `${formatBrusselsShortDate(new Date(day.start))} ${time(day.start)} – ${formatBrusselsShortDate(new Date(day.end))} ${time(day.end)}`
              }
              totalRequests={pendingCount}
              requestsSlot={
                <PartBoundary>
                  <Suspense
                    fallback={
                      <SkeletonRegion instant>
                        <SkeletonPanel cards={Math.min(pendingCount, 2)} />
                      </SkeletonRegion>
                    }
                  >
                    <PendingRequestCards
                      supabase={supabase}
                      organizationId={organizationId}
                      limit={PANEL_REQUESTS}
                      total={pendingCount}
                      origin={here}
                      ownEmployeeId={
                        context.membership.role === "owner" ? null : context.employeeId
                      }
                      approveAction={approveCorrectionAction}
                      rejectAction={rejectCorrectionAction}
                    />
                  </Suspense>
                </PartBoundary>
              }
            />
          </div>
        </ListNav>
      </RequestsPanelProvider>
    </PageContent>
  );
}
