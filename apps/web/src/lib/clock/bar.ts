import "server-only";

import {
  deriveShifts,
  effectiveEvents,
  type ClockEvent,
  type ClockEventSource,
  type ClockEventType,
  type Shift,
  type ShiftState,
} from "@cloxa/domain";

import { createClient } from "@/lib/supabase/server";

import { nowMs } from "./now";
import { loadClockingSitesOnce, loadMyStatusOnce } from "./request-reads";
import { clockingSiteId } from "./site-choice";
import { readChosenSiteId } from "./site-cookie";
import { statusForEmployee } from "./status";

const RECENT_EVENTS_WINDOW_MS = 3 * 24 * 3600 * 1000;

/** Everything the clock bar needs, plain data for the client. */
export interface ClockBarData {
  employeeId: string;
  siteId: string;
  state: Exclude<ShiftState, "off">;
  since: number;
  now: number;
  /** The open shift (its breaks give the running time). */
  openShifts: readonly Shift[];
}

/**
 * The clock bar's data, read exactly as the Klok screen reads it (`my_status`,
 * the employee's site assignment and recent events, under RLS). `null` when
 * the person is not clocked in, or no site is known yet (Klok asks for it).
 * A failed read hides the bar rather than breaking the page around it.
 */
export async function loadClockBar(
  organizationId: string,
  employeeId: string,
): Promise<ClockBarData | null> {
  try {
    const supabase = await createClient();
    const statusRows = await loadMyStatusOnce();
    const status = statusForEmployee(statusRows, employeeId);
    const state = status?.state as ShiftState | undefined;
    if (
      (state !== "working" && state !== "on_break") ||
      status?.open_shift_started_at == null
    ) {
      return null;
    }
    const since = Date.parse(status.open_shift_started_at);
    const now = nowMs();

    const sites = await loadClockingSitesOnce(employeeId);
    if (sites.length === 0) return null;

    // The same site as Klok: the open shift's own (see `clockingSiteId`).
    const siteId = clockingSiteId({
      siteIds: sites.map((site) => site.id),
      state,
      openShiftSiteId: status.last_event_site_id,
      chosenSiteId: sites.length > 1 ? await readChosenSiteId() : null,
    });
    if (siteId === null) return null;

    const { data: eventRows, error: eventsError } = await supabase
      .from("clock_events")
      .select(
        "id, type, occurred_at, employee_id, site_id, source, supersedes_event_id, correction_id, offline",
      )
      .eq("organization_id", organizationId)
      .eq("employee_id", employeeId)
      .gte("occurred_at", new Date(now - RECENT_EVENTS_WINDOW_MS).toISOString())
      .order("occurred_at");
    if (eventsError) return null;

    const events: ClockEvent[] = eventRows.map((row) => ({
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
    }));
    const openShifts = deriveShifts(effectiveEvents(events)).filter(
      (shift) => shift.open,
    );

    return { employeeId, siteId, state, since, now, openShifts };
  } catch {
    return null;
  }
}
