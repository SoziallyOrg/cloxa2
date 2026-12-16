import {
  brusselsDayKey,
  type ClockEvent,
  type ClockEventSource,
  type ClockEventType,
} from "@cloxa/domain";
import {
  formatBrusselsLongDay,
  formatBrusselsTime,
  t,
  type CatalogKey,
} from "@cloxa/i18n";

import type { StatusTone } from "@/components/ui/StatusLine";
import type { createClient } from "@/lib/supabase/server";

import {
  eventsInWindow,
  earliestTargetMs,
  mapWithLimit,
  windowSpans,
} from "./request-batch";
import { buildCorrectionDiff, type CorrectionRequestLike } from "./correction-diff";
import { resultingShiftLabel } from "./shift-label";
import { requestTiles } from "./today-board";

type Supabase = Awaited<ReturnType<typeof createClient>>;

const KIND_LABEL_KEY: Record<string, CatalogKey> = {
  add: "manageVragen.kindAdd",
  adjust: "manageVragen.kindAdjust",
  remove: "manageVragen.kindRemove",
};

const EVENT_TYPE_LABEL_KEY: Record<string, CatalogKey> = {
  clock_in: "manageVragen.eventTypeClockIn",
  clock_out: "manageVragen.eventTypeClockOut",
  break_start: "manageVragen.eventTypeBreakStart",
  break_end: "manageVragen.eventTypeBreakEnd",
};

const DECISION_TONE: Record<string, StatusTone> = {
  approved: "working",
  rejected: "danger",
};

/** Ids per `in(...)` query: keeps the request URL short. */
const ID_CHUNK = 100;
/** Event reads in flight at once for one list: a long queue must not fan out into the database. */
const READ_CONCURRENCY = 4;

/** One correction request, fully worded: the board only has to draw it. */
export interface RequestModel {
  readonly id: string;
  readonly employeeId: string;
  readonly employeeName: string;
  /** Who made the request: the employee, or a manager correcting directly. */
  readonly origin: "employee" | "manager";
  /** Display name of the requester (best-effort, fallback "een beheerder"). */
  readonly requestedByName: string;
  /** Display name of the decider; null while pending. */
  readonly decidedByName: string | null;
  /** Brussels day (`YYYY-MM-DD`) the request is about. */
  readonly dayKey: string;
  /** "Aangepast door Jan" or "Gevraagd door Anna · goedgekeurd door Jan"; null while pending. */
  readonly actorLine: string | null;
  /** "vrijdag 2 oktober". */
  readonly dayLabel: string;
  /** What was asked, in plain Dutch: "Vergeten in te klokken". */
  readonly kindLabel: string;
  /** Queued offline and too late to fit: shown as a small tag. */
  readonly offline: boolean;
  /** "Starttijd, Eindtijd": what the request touches. */
  readonly touches: string;
  /** The times before and after; `null` = nothing there. */
  readonly was: string | null;
  readonly wordt: string | null;
  readonly resultingShiftLabel: string | null;
  /** Null once the requester was anonymised (ADR 007). */
  readonly reason: string | null;
  /** Present for "Behandeld"; absent (open) shows the decide buttons. */
  readonly decision?: {
    readonly tone: StatusTone;
    readonly statusLabel: string;
    readonly note: string | null;
  };
}

interface CorrectionRow {
  id: string;
  employee_id: string;
  kind: string;
  offline: boolean;
  status: string;
  target_event_ids: string[];
  proposed: unknown;
  reason: string | null;
  decision_note: string | null;
  created_at: string;
  origin: string;
  requested_by: string;
  decided_by: string | null;
}

/** A user id as a display name; users who are no employee here get the fallback. */
export function resolveActorName(
  names: ReadonlyMap<string, string>,
  userId: string | null,
): string {
  return (userId ? names.get(userId) : undefined) ?? t("manageVragen.actorFallback");
}

/** The "who did it" line; null for an open request nobody decided yet. */
export function actorLine(input: {
  origin: "employee" | "manager";
  status: "pending" | "approved" | "rejected";
  employeeName: string;
  requestedByName: string;
  decidedByName: string | null;
}): string | null {
  if (input.origin === "manager") {
    return t("manageVragen.changedBy", { name: input.requestedByName });
  }
  // Withdrawing also records the employee as "decided_by": not a decision.
  if (input.status === "pending" || input.decidedByName === null) return null;
  return t(
    input.status === "approved"
      ? "manageVragen.requestedDecidedApproved"
      : "manageVragen.requestedDecidedRejected",
    { employee: input.employeeName, name: input.decidedByName },
  );
}

function toClockEvent(row: {
  id: string;
  type: string;
  occurred_at: string;
  employee_id: string;
  site_id: string;
  source: string;
  supersedes_event_id: string | null;
  correction_id: string | null;
}): ClockEvent {
  return {
    id: row.id,
    type: row.type as ClockEventType,
    occurredAt: Date.parse(row.occurred_at),
    employeeId: row.employee_id,
    siteId: row.site_id,
    source: row.source as ClockEventSource,
    ...(row.supersedes_event_id ? { supersedesEventId: row.supersedes_event_id } : {}),
    ...(row.correction_id ? { correctionId: row.correction_id } : {}),
  };
}

const COLUMNS =
  "id, employee_id, kind, status, target_event_ids, proposed, reason, decision_note, created_at, offline, origin, requested_by, decided_by";

export interface LoadRequestsOptions {
  /** Rows to read: all open ones (default 1000), or one page of decided ones (default 30). */
  limit?: number;
  employeeId?: string;
  /** Only these people (a site's staff). An empty list means nobody. */
  employeeIds?: readonly string[];
  /** `add`, `adjust` or `remove`. */
  kind?: string;
  /** "Behandeld" only: the decision. */
  decision?: "approved" | "rejected";
}

/**
 * Open requests (oldest first) or the latest decided ones (newest first), each
 * replayed against the employee's events so the manager sees was and wordt.
 * Filters are applied in the query, before the limit, and the order always
 * ends in the id so a page boundary never repeats or skips a row. RLS-scoped
 * reads only; the decisions themselves stay in `vragen/actions.ts`.
 */
export async function loadRequests(
  supabase: Supabase,
  organizationId: string,
  tab: "pending" | "decided",
  options: LoadRequestsOptions = {},
): Promise<RequestModel[]> {
  if (options.employeeIds && options.employeeIds.length === 0) return [];
  let base = supabase
    .from("correction_requests")
    .select(COLUMNS)
    .eq("organization_id", organizationId);
  if (options.employeeId) base = base.eq("employee_id", options.employeeId);
  if (options.employeeIds) base = base.in("employee_id", [...options.employeeIds]);
  if (options.kind) base = base.eq("kind", options.kind);
  const { data: requestRows, error: requestsError } =
    tab === "pending"
      ? await base
          .eq("status", "pending")
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .limit(options.limit ?? 1000)
      : await base
          .in(
            "status",
            options.decision ? [options.decision] : ["approved", "rejected"],
          )
          // Manager corrections are not employee requests: they stay out of "Behandeld".
          .neq("origin", "manager")
          .order("decided_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(options.limit ?? 30);
  if (requestsError) {
    throw new Error(`correction_requests_unavailable:${requestsError.code}`);
  }
  const requests = requestRows as CorrectionRow[];

  const employeeIds = [...new Set(requests.map((request) => request.employee_id))];
  // Requester and decider are user ids; they only resolve to a name when that
  // user is also an employee here (best-effort, like the schedule history).
  const actorIds = [
    ...new Set(
      requests.flatMap((request) =>
        request.decided_by
          ? [request.requested_by, request.decided_by]
          : [request.requested_by],
      ),
    ),
  ];
  // Batched: one query for every target, then one events window per employee
  // (per stretch of days; see windowSpans); each request filters its own
  // ±1 day out of that in memory.
  const proposedOf = (request: CorrectionRow) =>
    (request.proposed ?? {}) as {
      events?: readonly { occurred_at?: string; target_event_id?: string }[];
    };
  const targetIds = [
    ...new Set(
      requests
        .filter((request) => request.kind !== "add")
        .flatMap((request) => request.target_event_ids),
    ),
  ];
  const idChunks: string[][] = [];
  for (let i = 0; i < targetIds.length; i += ID_CHUNK) {
    idChunks.push(targetIds.slice(i, i + ID_CHUNK));
  }

  // The names and the targets need nothing from each other.
  const [
    { data: employeeRows, error: employeesError },
    { data: actorRows },
    targetResults,
  ] = await Promise.all([
    employeeIds.length === 0
      ? Promise.resolve({ data: [], error: null })
      : supabase
          .from("employees")
          .select("id, display_name")
          .eq("organization_id", organizationId)
          .in("id", employeeIds),
    actorIds.length === 0
      ? Promise.resolve({ data: [] })
      : supabase
          .from("employees")
          .select("user_id, display_name")
          .eq("organization_id", organizationId)
          .in("user_id", actorIds),
    mapWithLimit(idChunks, READ_CONCURRENCY, (ids) =>
      supabase
        .from("clock_events")
        .select("id, occurred_at")
        .eq("organization_id", organizationId)
        .in("id", ids),
    ),
  ]);
  if (employeesError) throw new Error(`employees_unavailable:${employeesError.code}`);
  const employeeNames = new Map(
    employeeRows.map((employee) => [employee.id, employee.display_name]),
  );
  const actorNames = new Map(
    (actorRows ?? []).flatMap((row) =>
      row.user_id === null ? [] : [[row.user_id, row.display_name] as const],
    ),
  );
  // A target that is not returned (gone, or not visible) falls back to the
  // request's creation time below. A read that failed does not: the preview
  // would anchor on the wrong day, so the page errors instead.
  const targetTimes = new Map<string, string>();
  for (const { data, error } of targetResults) {
    if (error) throw new Error(`clock_events_unavailable:${error.code}`);
    for (const row of data ?? []) targetTimes.set(row.id, row.occurred_at);
  }

  const anchors = requests.map((request) => {
    const proposed = proposedOf(request);
    let anchorMs: number | null = null;
    if (request.kind === "add") {
      anchorMs = proposed.events?.[0]?.occurred_at
        ? Date.parse(proposed.events[0]!.occurred_at!)
        : null;
    } else if (request.target_event_ids.length > 0) {
      anchorMs = earliestTargetMs(request.target_event_ids, targetTimes);
    }
    return anchorMs ?? Date.parse(request.created_at);
  });

  const spans = windowSpans(
    requests.map((request, index) => ({
      id: request.id,
      employeeId: request.employee_id,
      anchorMs: anchors[index]!,
    })),
  );
  const windowResults = await mapWithLimit(spans, READ_CONCURRENCY, async (span) => {
    const { data, error } = await supabase
      .from("clock_events")
      .select(
        "id, type, occurred_at, employee_id, site_id, source, supersedes_event_id, correction_id",
      )
      .eq("organization_id", organizationId)
      .eq("employee_id", span.employeeId)
      .gte("occurred_at", new Date(span.fromMs).toISOString())
      .lte("occurred_at", new Date(span.toMs).toISOString())
      .order("occurred_at");
    if (error) throw new Error(`clock_events_unavailable:${error.code}`);
    return data;
  });
  const windowEvents = windowResults.flat();

  return requests.map((request, index): RequestModel => {
    const proposed = proposedOf(request);
    const anchor = anchors[index]!;
    const windowRows = eventsInWindow(windowEvents, {
      employeeId: request.employee_id,
      anchorMs: anchor,
    });

    const requestLike: CorrectionRequestLike = {
      kind: request.kind as CorrectionRequestLike["kind"],
      targetEventIds: request.target_event_ids,
      proposed: proposed as CorrectionRequestLike["proposed"],
    };
    const diff = buildCorrectionDiff(requestLike, windowRows.map(toClockEvent));

    const changes = diff.changes.map((change) => ({
      typeLabel: t(EVENT_TYPE_LABEL_KEY[change.type] ?? "manageVragen.kindAdd"),
      beforeLabel: change.beforeIso
        ? formatBrusselsTime(new Date(change.beforeIso))
        : null,
      afterLabel: change.afterIso
        ? formatBrusselsTime(new Date(change.afterIso))
        : null,
    }));
    const tiles = requestTiles(changes);

    const employeeName = employeeNames.get(request.employee_id) ?? "?";
    const requestedByName = resolveActorName(actorNames, request.requested_by);
    const decidedByName = request.decided_by
      ? resolveActorName(actorNames, request.decided_by)
      : null;
    const model: RequestModel = {
      id: request.id,
      employeeId: request.employee_id,
      employeeName,
      origin: request.origin === "manager" ? "manager" : "employee",
      requestedByName,
      decidedByName,
      dayKey: brusselsDayKey(anchor),
      actorLine: actorLine({
        origin: request.origin === "manager" ? "manager" : "employee",
        status:
          request.status === "approved" || request.status === "rejected"
            ? request.status
            : "pending",
        employeeName,
        requestedByName,
        decidedByName,
      }),
      dayLabel: formatBrusselsLongDay(new Date(anchor)),
      kindLabel: request.offline
        ? // Queued offline and did not fit: say so, not "vergeten".
          t("offline.requestLabel")
        : t(KIND_LABEL_KEY[request.kind] ?? "manageVragen.kindAdd"),
      offline: request.offline,
      touches: [...new Set(changes.map((change) => change.typeLabel))].join(", "),
      was: tiles.was,
      wordt: tiles.wordt,
      resultingShiftLabel: resultingShiftLabel(diff.affectedShifts),
      reason: request.reason,
    };
    return tab === "pending"
      ? model
      : {
          ...model,
          decision: {
            tone: DECISION_TONE[request.status] ?? "off",
            statusLabel:
              request.status === "approved"
                ? t("manageVragen.decisionApproved")
                : t("manageVragen.decisionRejected"),
            note: request.decision_note,
          },
        };
  });
}
