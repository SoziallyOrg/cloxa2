import "server-only";

import type { SchedulePattern } from "@cloxa/db";
import { brusselsDayKey } from "@cloxa/domain";
import {
  brusselsLocalToInstant,
  formatBrusselsShortDate,
  formatBrusselsTime,
  t,
} from "@cloxa/i18n";

import type { WeekChange } from "@/components/manage/WeekChanges";
import { requestChanges } from "@/components/employee/request-changes";
import { versionLines } from "@/lib/schedule/notice";
import { idGroups, mapWithLimit } from "@/lib/supabase/groups";
import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

/** Ids per request (they travel in the address), and requests at once. */
const PER_CALL = 100;
const PARALLEL = 4;

const noon = (day: string) => brusselsLocalToInstant(day, "12:00");

/**
 * What was changed about the days of one week: corrections (by a manager, or a question
 * that was approved) and schedules, newest first, with "was" and "wordt" where there is
 * one. Read as the viewer, under RLS. `correctionIds` come from the week's own events,
 * so a correction shows with the week it is about, whenever it was made.
 */
export async function loadWeekChanges(
  supabase: Supabase,
  input: {
    organizationId: string;
    /** The people of the week, with their names. */
    names: ReadonlyMap<string, string>;
    correctionIds: readonly string[];
    from: string;
    to: string;
  },
): Promise<WeekChange[]> {
  const { organizationId, names } = input;
  const [corrections, schedules] = await Promise.all([
    mapWithLimit(
      idGroups([...input.correctionIds], PER_CALL),
      PARALLEL,
      async (ids) => {
        const { data, error } = await supabase
          .from("correction_requests")
          .select(
            "id, kind, origin, reason, employee_id, decided_at, decided_by, proposed, target_event_ids",
          )
          .eq("organization_id", organizationId)
          .eq("status", "approved")
          .in("id", ids);
        if (error) throw new Error(`correction_requests_unavailable:${error.code}`);
        return data;
      },
    ).then((groups) => groups.flat()),
    // By the people shown: nothing of others is read, and nobody's change is cut off.
    mapWithLimit(idGroups([...names.keys()], PER_CALL), PARALLEL, async (ids) => {
      const { data, error } = await supabase
        .from("schedules")
        .select(
          "id, employee_id, valid_from, pattern, day_change, created_by, created_at",
        )
        .eq("organization_id", organizationId)
        .in("employee_id", ids)
        .gte("valid_from", input.from)
        .lte("valid_from", input.to);
      if (error) throw new Error(`schedules_unavailable:${error.code}`);
      return data;
    }).then((groups) => groups.flat()),
  ]);

  const targetIds = [...new Set(corrections.flatMap((row) => row.target_event_ids))];
  const userIds = [
    ...new Set([
      ...corrections.flatMap((row) => (row.decided_by ? [row.decided_by] : [])),
      ...schedules.map((row) => row.created_by),
    ]),
  ];
  const [targets, authors] = await Promise.all([
    mapWithLimit(idGroups(targetIds, PER_CALL), PARALLEL, async (ids) => {
      const { data, error } = await supabase
        .from("clock_events")
        .select("id, type, occurred_at")
        .eq("organization_id", organizationId)
        .in("id", ids);
      if (error) throw new Error(`clock_events_unavailable:${error.code}`);
      return data.map((row) => ({
        id: row.id,
        type: row.type,
        occurredAt: row.occurred_at,
      }));
    }).then((groups) => groups.flat()),
    mapWithLimit(idGroups(userIds, PER_CALL), PARALLEL, async (ids) => {
      const { data, error } = await supabase
        .from("employees")
        .select("user_id, display_name")
        .eq("organization_id", organizationId)
        .in("user_id", ids);
      if (error) throw new Error(`employees_unavailable:${error.code}`);
      return data;
    }).then((groups) => groups.flat()),
  ]);
  const authorNames = new Map(authors.map((row) => [row.user_id, row.display_name]));
  const when = (iso: string) => {
    const at = new Date(iso);
    return `${formatBrusselsShortDate(at)} ${formatBrusselsTime(at)}`;
  };

  const changes: { readonly at: string; readonly change: WeekChange }[] = [];
  for (const row of corrections) {
    const name = names.get(row.employee_id);
    // Someone outside the chosen location, or not visible to this viewer.
    if (name === undefined || row.decided_at === null) continue;
    const change = requestChanges({
      kind: row.kind,
      proposed: row.proposed,
      targetEventIds: row.target_event_ids,
      targetEvents: targets,
    });
    const day = change.dayIso ? brusselsDayKey(Date.parse(change.dayIso)) : null;
    changes.push({
      at: row.decided_at,
      change: {
        id: row.id,
        kind: row.origin === "manager" ? "correction" : "question",
        name,
        day: day ? formatBrusselsShortDate(noon(day)) : null,
        lines: change.changes.map(({ typeLabel, was, willBe }) => ({
          label: typeLabel,
          was,
          willBe,
        })),
        reason: row.reason || null,
        made: when(row.decided_at),
        by: (row.decided_by && authorNames.get(row.decided_by)) || null,
      },
    });
  }
  for (const row of schedules) {
    const name = names.get(row.employee_id);
    if (name === undefined) continue;
    const start = formatBrusselsShortDate(noon(row.valid_from));
    changes.push({
      at: row.created_at,
      change: {
        id: row.id,
        kind: "schedule",
        name,
        day: row.day_change ? start : t("manageWeek.changesFrom", { day: start }),
        lines: versionLines({
          ...row,
          pattern: row.pattern as SchedulePattern,
        }).map((line) => ({ label: null, was: null, willBe: line })),
        reason: null,
        made: when(row.created_at),
        by: authorNames.get(row.created_by) ?? null,
      },
    });
  }
  return changes
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    .map(({ change }) => change);
}
