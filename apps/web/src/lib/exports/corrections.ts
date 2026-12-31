/**
 * The correction history of a `cloxa.export.v2` snapshot (ADR 011). Pure: the
 * loader reads `rpc_export_corrections`, this module checks that answer and
 * shapes it into `ExportCorrection`s. Nothing here decides who may see what;
 * the database did that before the rows got here.
 *
 * Each correction becomes a list of changes. An adjust or remove pairs every
 * original event with the event that replaced it (the stored one when the
 * request was approved, the proposed time when it was rejected). An add has no
 * original. Sort orders are fixed so the same data gives the same signed bytes.
 */
import { z } from "zod";

import {
  ACTOR_ROLES,
  CORRECTION_EVENT_TYPES,
  type ExportActor,
  type ExportCorrection,
  type ExportCorrectionEvent,
} from "./content";
import { brusselsIsoLocal } from "./brussels";

const instant = z.iso.datetime();
const eventType = z.enum(CORRECTION_EVENT_TYPES);

const rawEvent = z.strictObject({
  id: z.uuid(),
  type: eventType,
  occurred_at: instant,
  site_id: z.uuid(),
});

const rawActor = z.strictObject({
  name: z.string().nullable(),
  role: z.enum(ACTOR_ROLES).nullable(),
});

/** One row of `rpc_export_corrections`. */
export const rawCorrectionSchema = z.strictObject({
  id: z.uuid(),
  employee_id: z.uuid(),
  kind: z.enum(["add", "adjust", "remove"]),
  origin: z.enum(["employee", "manager"]),
  status: z.enum(["approved", "rejected"]),
  requested_at: instant,
  requested_by: rawActor,
  reason: z.string().nullable(),
  decided_at: instant,
  decided_by: rawActor,
  decision_note: z.string().nullable(),
  /** The events the request targeted, in the order it listed them. */
  originals: z.array(rawEvent),
  /** The events its approval appended. */
  results: z.array(rawEvent.extend({ supersedes_event_id: z.uuid().nullable() })),
  /** What the request proposed, in the order it listed it. */
  proposed: z.array(
    z.strictObject({
      target_event_id: z.uuid().nullable(),
      type: eventType.nullable(),
      site_id: z.uuid().nullable(),
      occurred_at: instant,
    }),
  ),
});
export type RawCorrection = z.output<typeof rawCorrectionSchema>;

export const rawCorrectionsSchema = z.array(rawCorrectionSchema);

export interface CorrectionEmployee {
  readonly code: string | null;
  readonly name: string;
}

function compare(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function eventRef(
  id: string | null,
  type: ExportCorrectionEvent["type"],
  occurredAt: string,
  siteId: string,
  siteNames: ReadonlyMap<string, string>,
): ExportCorrectionEvent {
  const ms = Date.parse(occurredAt);
  return {
    id,
    type,
    occurred_utc: new Date(ms).toISOString(),
    occurred_local: brusselsIsoLocal(ms),
    site_id: siteId,
    site_name: siteNames.get(siteId) ?? "",
  };
}

type Change = ExportCorrection["changes"][number];

/** Pair what a request touched with what it became, or would have become. */
function changesOf(
  raw: RawCorrection,
  siteNames: ReadonlyMap<string, string>,
): Change[] {
  const approved = raw.status === "approved";
  const changes: Change[] = [];

  if (raw.kind === "add") {
    const news = approved
      ? raw.results.map((event) => ({ ...event, stored: true }))
      : raw.proposed.flatMap((item) =>
          item.type === null || item.site_id === null
            ? []
            : [
                {
                  id: null,
                  type: item.type,
                  occurred_at: item.occurred_at,
                  site_id: item.site_id,
                  stored: false,
                },
              ],
        );
    for (const item of news) {
      changes.push({
        original: null,
        new: eventRef(
          item.stored ? item.id : null,
          item.type,
          item.occurred_at,
          item.site_id,
          siteNames,
        ),
      });
    }
  } else {
    for (const original of raw.originals) {
      const originalRef = eventRef(
        original.id,
        original.type,
        original.occurred_at,
        original.site_id,
        siteNames,
      );
      let replacement: ExportCorrectionEvent | null = null;
      if (approved) {
        const result = raw.results.find(
          (event) => event.supersedes_event_id === original.id,
        );
        if (result !== undefined) {
          replacement = eventRef(
            result.id,
            result.type,
            result.occurred_at,
            result.site_id,
            siteNames,
          );
        }
      } else if (raw.kind === "adjust") {
        const proposed = raw.proposed.find(
          (item) => item.target_event_id === original.id,
        );
        if (proposed !== undefined) {
          // An adjust keeps the type and the site of the event it moves.
          replacement = eventRef(
            null,
            original.type,
            proposed.occurred_at,
            original.site_id,
            siteNames,
          );
        }
      }
      changes.push({ original: originalRef, new: replacement });
    }
  }

  return changes.sort(
    (a, b) =>
      compare(
        (a.original ?? a.new)?.occurred_utc ?? "",
        (b.original ?? b.new)?.occurred_utc ?? "",
      ) ||
      compare(a.original?.id ?? "", b.original?.id ?? "") ||
      compare(a.new?.id ?? "", b.new?.id ?? "") ||
      compare(a.new?.type ?? "", b.new?.type ?? ""),
  );
}

/**
 * The person who asked is the employee themselves for an employee request.
 * When their login is gone (an anonymised employee) the database has no name
 * for them: the employee row, which already carries a placeholder name, fills in.
 */
function requester(raw: RawCorrection, employee: CorrectionEmployee): ExportActor {
  if (raw.origin !== "employee") return { ...raw.requested_by };
  return {
    name: raw.requested_by.name ?? employee.name,
    role: raw.requested_by.role ?? "employee",
  };
}

/**
 * Shape the database rows. Corrections of people who are not in the export
 * (not visible, or filtered out by an agency) are dropped. Sorted by employee
 * (name, id), request time, then id.
 */
export function buildCorrections(
  raw: readonly RawCorrection[],
  employees: ReadonlyMap<string, CorrectionEmployee>,
  siteNames: ReadonlyMap<string, string>,
): ExportCorrection[] {
  const built: ExportCorrection[] = [];
  for (const item of raw) {
    const employee = employees.get(item.employee_id);
    if (employee === undefined) continue;
    const requestedMs = Date.parse(item.requested_at);
    const decidedMs = Date.parse(item.decided_at);
    built.push({
      id: item.id,
      employee_id: item.employee_id,
      employee_code: employee.code,
      employee_name: employee.name,
      kind: item.kind,
      origin: item.origin,
      requested_utc: new Date(requestedMs).toISOString(),
      requested_local: brusselsIsoLocal(requestedMs),
      requested_by: requester(item, employee),
      reason: item.reason,
      decision: item.status,
      decided_utc: new Date(decidedMs).toISOString(),
      decided_local: brusselsIsoLocal(decidedMs),
      decided_by: { ...item.decided_by },
      decision_note: item.decision_note,
      changes: changesOf(item, siteNames),
    });
  }
  return built.sort(
    (a, b) =>
      compare(a.employee_name, b.employee_name) ||
      compare(a.employee_id, b.employee_id) ||
      compare(a.requested_utc, b.requested_utc) ||
      compare(a.id, b.id),
  );
}

/** Every instant a correction touched: its original and its new events. */
export function touchedInstants(correction: ExportCorrection): number[] {
  const instants: number[] = [];
  for (const change of correction.changes) {
    if (change.original) instants.push(Date.parse(change.original.occurred_utc));
    if (change.new) instants.push(Date.parse(change.new.occurred_utc));
  }
  return instants;
}
