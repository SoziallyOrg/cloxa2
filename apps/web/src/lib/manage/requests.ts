import {
  brusselsDayKey,
  type ClockEvent,
  type ClockEventSource,
  type ClockEventType,
} from "@cloxa/domain";
import { formatBrusselsLongDay, t, type CatalogKey } from "@cloxa/i18n";

import type { StatusTone } from "@/components/ui/StatusLine";
import { describeInstant, describeRange, describeSpan } from "@/lib/corrections/form";
import { removedKind } from "@/lib/corrections/removal";
import { idGroups, mapWithLimit } from "@/lib/supabase/groups";
import type { createClient } from "@/lib/supabase/server";

import {
  eventsInWindow,
  requestAnchorMs,
  rowsBeforeCorrection,
  windowSpans,
} from "./request-batch";
import {
  buildCorrectionDiff,
  type CorrectionRequestLike,
  type EventChange,
} from "./correction-diff";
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

const eventTypeLabel = (type: string) =>
  t(EVENT_TYPE_LABEL_KEY[type] ?? "manageVragen.kindAdd");

/**
 * A removal in words: a pause or a whole shift as one thing, and one sentence with the
 * day and every time that disappears. `changes` are the removed registrations.
 */
export function removalWords(
  changes: readonly EventChange[],
  dayKey: string,
  day: string,
): { kindLabel: string | null; was: string | null; removes: string } | null {
  const removed = changes
    .flatMap(({ type, beforeIso }) =>
      beforeIso === null ? [] : [{ type: type as string, occurredAtIso: beforeIso }],
    )
    .sort((a, b) => Date.parse(a.occurredAtIso) - Date.parse(b.occurredAtIso));
  if (removed.length === 0) return null;
  const sentence = (what: string) =>
    t("manageVragen.removes", { day: day.toLowerCase(), what });

  const kind = removedKind(removed.map(({ type }) => type));
  if (kind === null || kind === "moment") {
    const moments = removed.map(({ type, occurredAtIso }) =>
      t("correctionForm.targetOption", {
        type: eventTypeLabel(type),
        time: describeInstant(new Date(occurredAtIso), dayKey),
      }),
    );
    return { kindLabel: null, was: null, removes: sentence(moments.join(", ")) };
  }
  const range = describeSpan(removed, dayKey);
  if (kind === "break") {
    return {
      kindLabel: t("manageVragen.kindRemoveBreak"),
      was: range,
      removes: sentence(t("manageVragen.removesBreak", { range })),
    };
  }
  const breaks = removed.flatMap(({ type, occurredAtIso }, index) => {
    if (type !== "break_start") return [];
    const next = removed[index + 1];
    const end = next?.type === "break_end" ? new Date(next.occurredAtIso) : null;
    return [describeRange(new Date(occurredAtIso), end, dayKey)];
  });
  return {
    kindLabel: t("manageVragen.kindRemoveShift"),
    was: range,
    removes: sentence(
      breaks.length === 0
        ? t("manageVragen.removesShift", { range })
        : t("manageVragen.removesShiftBreaks", { range, breaks: breaks.join(", ") }),
    ),
  };
}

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
  /** A removal: the day and every time that disappears. Null for anything else. */
  readonly removes: string | null;
  /** Where it is about, for a person with more than one site; null otherwise. */
  readonly siteName: string | null;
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
  decided_at: string | null;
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

interface EventRow {
  id: string;
  type: string;
  occurred_at: string;
  employee_id: string;
  site_id: string;
  source: string;
  supersedes_event_id: string | null;
  correction_id: string | null;
}

const EVENT_COLUMNS =
  "id, type, occurred_at, employee_id, site_id, source, supersedes_event_id, correction_id";

function toClockEvent(row: EventRow): ClockEvent {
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
  "id, employee_id, kind, status, target_event_ids, proposed, reason, decision_note, created_at, offline, origin, requested_by, decided_by, decided_at";

/** The list's own order, for rows that came in more than one read. */
function compareRequests(tab: "pending" | "decided") {
  // Timestamps and ids compare as text: PostgREST writes them all the same way.
  const text = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return (a: CorrectionRow, b: CorrectionRow) =>
    tab === "pending"
      ? text(a.created_at, b.created_at) || text(a.id, b.id)
      : text(b.decided_at ?? "", a.decided_at ?? "") || text(b.id, a.id);
}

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
  const limit = options.limit ?? (tab === "pending" ? 1000 : 30);
  const readRequests = async (people: readonly string[] | null) => {
    let base = supabase
      .from("correction_requests")
      .select(COLUMNS)
      .eq("organization_id", organizationId);
    if (options.employeeId) base = base.eq("employee_id", options.employeeId);
    if (people) base = base.in("employee_id", [...people]);
    if (options.kind) base = base.eq("kind", options.kind);
    const { data, error } =
      tab === "pending"
        ? await base
            .eq("status", "pending")
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
            .limit(limit)
        : await base
            .in(
              "status",
              options.decision ? [options.decision] : ["approved", "rejected"],
            )
            // Manager corrections are not employee requests: they stay out of "Behandeld".
            .neq("origin", "manager")
            .order("decided_at", { ascending: false })
            .order("id", { ascending: false })
            .limit(limit);
    if (error) throw new Error(`correction_requests_unavailable:${error.code}`);
    return data as CorrectionRow[];
  };
  // A large site's people do not fit in one address. Each group gives its own
  // first `limit` rows; together they are sorted and cut again.
  const peopleGroups: (string[] | null)[] = options.employeeIds
    ? idGroups(options.employeeIds)
    : [null];
  const requests = (await mapWithLimit(peopleGroups, READ_CONCURRENCY, readRequests))
    .flat()
    .sort(compareRequests(tab))
    .slice(0, limit);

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
      events?: readonly {
        occurred_at?: string;
        target_event_id?: string;
        site_id?: string;
      }[];
    };
  const targetIds = [
    ...new Set(
      requests
        .filter((request) => request.kind !== "add")
        .flatMap((request) => request.target_event_ids),
    ),
  ];
  // The names, the targets and the sites need nothing from each other.
  const [
    employeeResults,
    actorResults,
    targetResults,
    assignmentResults,
    { data: siteRows, error: sitesError },
  ] = await Promise.all([
    mapWithLimit(idGroups(employeeIds), READ_CONCURRENCY, (ids) =>
      supabase
        .from("employees")
        .select("id, display_name")
        .eq("organization_id", organizationId)
        .in("id", ids),
    ),
    mapWithLimit(idGroups(actorIds), READ_CONCURRENCY, (ids) =>
      supabase
        .from("employees")
        .select("user_id, display_name")
        .eq("organization_id", organizationId)
        .in("user_id", ids),
    ),
    mapWithLimit(idGroups(targetIds), READ_CONCURRENCY, (ids) =>
      supabase
        .from("clock_events")
        .select(EVENT_COLUMNS)
        .eq("organization_id", organizationId)
        .in("id", ids),
    ),
    mapWithLimit(idGroups(employeeIds), READ_CONCURRENCY, (ids) =>
      supabase
        .from("site_assignments")
        .select("employee_id, site_id")
        .eq("organization_id", organizationId)
        .in("employee_id", ids),
    ),
    supabase.from("sites").select("id, name").eq("organization_id", organizationId),
  ]);
  if (sitesError) throw new Error(`sites_unavailable:${sitesError.code}`);
  const siteNames = new Map(siteRows.map((site) => [site.id, site.name]));
  const siteCounts = new Map<string | null, number>();
  for (const { data, error } of assignmentResults) {
    if (error) throw new Error(`site_assignments_unavailable:${error.code}`);
    for (const row of data ?? []) {
      siteCounts.set(row.employee_id, (siteCounts.get(row.employee_id) ?? 0) + 1);
    }
  }
  const employeeNames = new Map<string, string>();
  for (const { data, error } of employeeResults) {
    if (error) throw new Error(`employees_unavailable:${error.code}`);
    for (const row of data ?? []) employeeNames.set(row.id, row.display_name);
  }
  // Best-effort: a failed read leaves the fallback name.
  const actorNames = new Map(
    actorResults
      .flatMap((result) => result.data ?? [])
      .flatMap((row) =>
        row.user_id === null ? [] : [[row.user_id, row.display_name] as const],
      ),
  );
  // A target that is not returned (gone, or not visible) falls back to the
  // request's creation time below. A read that failed does not: the preview
  // would anchor on the wrong day, so the page errors instead.
  const targetRows = new Map<string, EventRow>();
  const targetTimes = new Map<string, string>();
  for (const { data, error } of targetResults) {
    if (error) throw new Error(`clock_events_unavailable:${error.code}`);
    for (const row of data ?? []) {
      targetRows.set(row.id, row);
      targetTimes.set(row.id, row.occurred_at);
    }
  }

  const anchors = requests.map(
    (request) =>
      requestAnchorMs(request, targetTimes) ?? Date.parse(request.created_at),
  );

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
      .select(EVENT_COLUMNS)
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
    let windowRows: EventRow[] = eventsInWindow(windowEvents, {
      employeeId: request.employee_id,
      anchorMs: anchor,
    });
    // A target may lie outside the window, so it is added from its own read.
    const read = new Set(windowRows.map((row) => row.id));
    const missing = request.target_event_ids.flatMap((id) => {
      const row = targetRows.get(id);
      return row && !read.has(id) ? [row] : [];
    });
    windowRows = [...windowRows, ...missing];
    if (tab === "decided") {
      // "Was" and "wordt" are about the moment of the decision.
      windowRows = rowsBeforeCorrection(windowRows, {
        id: request.id,
        targetEventIds: request.target_event_ids,
      });
    }

    const requestLike: CorrectionRequestLike = {
      kind: request.kind as CorrectionRequestLike["kind"],
      targetEventIds: request.target_event_ids,
      proposed: proposed as CorrectionRequestLike["proposed"],
    };
    const diff = buildCorrectionDiff(requestLike, windowRows.map(toClockEvent));

    const dayKey = brusselsDayKey(anchor);
    const dayLabel = formatBrusselsLongDay(new Date(anchor));
    const changes = diff.changes.map((change) => ({
      typeLabel: eventTypeLabel(change.type),
      beforeLabel: change.beforeIso
        ? describeInstant(new Date(change.beforeIso), dayKey)
        : null,
      afterLabel: change.afterIso
        ? describeInstant(new Date(change.afterIso), dayKey)
        : null,
    }));
    const tiles = requestTiles(changes);
    const removal =
      request.kind === "remove" ? removalWords(diff.changes, dayKey, dayLabel) : null;

    const siteIds =
      request.kind === "add"
        ? (proposed.events ?? []).flatMap((event) => event.site_id ?? [])
        : request.target_event_ids.flatMap((id) => targetRows.get(id)?.site_id ?? []);
    const siteName =
      (siteCounts.get(request.employee_id) ?? 0) > 1
        ? [...new Set(siteIds)].flatMap((id) => siteNames.get(id) ?? []).join(", ")
        : "";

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
      dayKey,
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
      dayLabel,
      kindLabel: request.offline
        ? // Queued offline and did not fit: say so, not "vergeten".
          t("offline.requestLabel")
        : (removal?.kindLabel ??
          t(KIND_LABEL_KEY[request.kind] ?? "manageVragen.kindAdd")),
      offline: request.offline,
      touches: [...new Set(changes.map((change) => change.typeLabel))].join(", "),
      was: removal?.was ?? tiles.was,
      wordt: tiles.wordt,
      removes: removal?.removes ?? null,
      siteName: siteName || null,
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
