import "server-only";

import { brusselsDayKey } from "@cloxa/domain";
import { managerCorrectionAuthors, type CloxaClient } from "@cloxa/db";

import {
  requestChanges,
  type TargetEvent,
} from "@/components/employee/request-changes";

import type { ReverseInput, ReverseNewEvent } from "./manager-change-reverse";
import { MANAGER_CHANGE_WINDOW_DAYS, type ManagerChange } from "./manager-changes";

const DAY_MS = 24 * 3600 * 1000;
/** More than the cards show, so "nog N" can count them. */
const LOADED = 10;

const COLUMNS = "id, kind, reason, decided_at, proposed, target_event_ids";

type Row = {
  id: string;
  kind: string;
  reason: string | null;
  decided_at: string | null;
  proposed: unknown;
  target_event_ids: string[];
};

/** Rows -> notices: the author (definer function) and the "was / nu" lines (RLS reads). */
async function toChanges(
  supabase: CloxaClient,
  rows: readonly Row[],
  targetsOut?: Map<string, TargetEvent & { siteId: string }>,
): Promise<ManagerChange[]> {
  if (rows.length === 0) return [];
  const targetIds = [...new Set(rows.flatMap((row) => row.target_event_ids))];
  const [authors, targetsResult] = await Promise.all([
    managerCorrectionAuthors(supabase, { ids: rows.map((row) => row.id) }),
    targetIds.length === 0
      ? Promise.resolve({ data: [], error: null })
      : supabase
          .from("clock_events")
          .select("id, type, occurred_at, site_id")
          .in("id", targetIds),
  ]);
  if (targetsResult.error) throw new Error(targetsResult.error.code);
  const targetEvents = targetsResult.data.map((row) => ({
    id: row.id,
    type: row.type,
    occurredAt: row.occurred_at,
    siteId: row.site_id,
  }));
  for (const target of targetEvents) targetsOut?.set(target.id, target);
  const authorById = new Map(authors.map((author) => [author.correctionId, author]));

  const changes: ManagerChange[] = [];
  for (const row of rows) {
    const author = authorById.get(row.id);
    // No author row: the employee's own action, or not theirs. Say nothing.
    if (!author || row.decided_at === null) continue;
    const {
      changes: lines,
      dayLabel,
      dayIso,
    } = requestChanges({
      kind: row.kind,
      proposed: row.proposed,
      targetEventIds: row.target_event_ids,
      targetEvents,
    });
    changes.push({
      id: row.id,
      decidedAt: row.decided_at,
      authorName: author.authorName,
      dayLabel,
      dayKey: dayIso ? brusselsDayKey(Date.parse(dayIso)) : null,
      reason: row.reason || null,
      changes: lines,
    });
  }
  return changes;
}

/**
 * The employee's own recent manager corrections, with the manager's name
 * (the one definer function, `rpc_manager_correction_authors`) and what
 * changed. Everything else is read under RLS: only the employee's own rows.
 * A change the employee made to their own record is left out (no author row).
 * A failed read shows no notice rather than breaking /app.
 */
export async function loadManagerChanges(
  supabase: CloxaClient,
  organizationId: string,
  employeeId: string,
  nowMs: number,
): Promise<ManagerChange[]> {
  try {
    const since = new Date(nowMs - MANAGER_CHANGE_WINDOW_DAYS * DAY_MS).toISOString();
    const { data: rows, error } = await supabase
      .from("correction_requests")
      .select(COLUMNS)
      // organization_id first: the table's indexes lead with it.
      .eq("organization_id", organizationId)
      .eq("employee_id", employeeId)
      .eq("origin", "manager")
      .eq("status", "approved")
      .gte("decided_at", since)
      .order("decided_at", { ascending: false })
      .limit(LOADED);
    if (error) throw new Error(error.code);
    return await toChanges(supabase, rows);
  } catch (error) {
    console.error("manager_changes_failed", (error as { message?: string }).message);
    return [];
  }
}

/** The change plus what `reverseOfManagerChange` needs to undo it. */
export interface ManagerChangeDetail {
  readonly change: ManagerChange;
  readonly kind: string;
  /** The change's targets in request order; null when one could not be read. */
  readonly oldEvents: ReverseInput["oldEvents"] | null;
  /** Where the change's targets were; null when there are none or they differ. */
  readonly oldSiteId: string | null;
  /** Events the change wrote (no voids). */
  readonly newEvents: readonly ReverseNewEvent[];
}

/**
 * One of the employee's own manager changes by id (the "Klopt niet" link), at
 * any age. Null for anything else: another person's, an employee-made request,
 * a change the employee made themselves, or a failed read.
 */
export async function loadManagerChange(
  supabase: CloxaClient,
  organizationId: string,
  employeeId: string,
  id: string,
): Promise<ManagerChangeDetail | null> {
  try {
    const { data: rows, error } = await supabase
      .from("correction_requests")
      .select(COLUMNS)
      .eq("organization_id", organizationId)
      .eq("id", id)
      .eq("employee_id", employeeId)
      .eq("origin", "manager")
      .eq("status", "approved")
      .limit(1);
    if (error) throw new Error(error.code);
    const row = rows[0];
    if (!row) return null;
    const targets = new Map<string, TargetEvent & { siteId: string }>();
    const change = (await toChanges(supabase, rows, targets))[0];
    if (!change) return null;

    const oldEvents = row.target_event_ids.map((targetId) => targets.get(targetId));
    const { data: written, error: writtenError } = await supabase
      .from("clock_events")
      .select("id, type, occurred_at, supersedes_event_id")
      .eq("organization_id", organizationId)
      .eq("employee_id", employeeId)
      .eq("correction_id", id);
    if (writtenError) throw new Error(writtenError.code);
    const oldSites = [...new Set([...targets.values()].map((event) => event.siteId))];
    return {
      change,
      kind: row.kind,
      oldEvents: oldEvents.every((event) => event !== undefined)
        ? oldEvents.map((event) => ({
            id: event.id,
            type: event.type,
            occurredAt: event.occurredAt,
          }))
        : null,
      oldSiteId: oldSites.length === 1 ? oldSites[0]! : null,
      newEvents: written
        // A registration changed again since is not selectable: the form's day list
        // (effective events only) catches that in `reverseOfManagerChange`.
        .filter((event) => event.type !== "void")
        .map((event) => ({
          id: event.id,
          type: event.type,
          occurredAt: event.occurred_at,
          supersedesEventId: event.supersedes_event_id,
        })),
    };
  } catch (error) {
    console.error("manager_change_failed", (error as { message?: string }).message);
    return null;
  }
}
