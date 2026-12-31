/**
 * The `cloxa.export.v1` and `cloxa.export.v2` snapshots: one row per employee
 * per Brussels day. Durations are integer milliseconds, instants are UTC ISO
 * strings with a Brussels local twin. Field names are snake_case and stable:
 * changing them means a new format version. Additive optional keys (`modules`,
 * `interim_agency`, a row's `modules`) keep a version; any other key is refused.
 *
 * v2 (ADR 011) is v1 plus the correction history: a `corrections` list and,
 * per shift, the ids of the corrections that touched it. New exports are v2;
 * stored v1 exports stay readable and verifiable as they are.
 *
 * A v2 row's `planned_ms` and `deviation_ms` may be null (ADR 011 amendment):
 * only in a site-filtered export, on a day the person also worked at a site
 * outside the export. The plan has no site, so comparing it with part of the
 * day would show a false shortfall. Every v2 export made before still parses.
 *
 * Counting (ADR 020): instants are exact, durations are whole minutes, the
 * difference of the minutes shown. A shift that is still open has null durations
 * and its day a null `deviation_ms`. Exports made before that have durations to
 * the millisecond and count an open shift up to its last event; they still parse.
 */
import { hasControlCharacter, MODULE_IDS } from "@cloxa/modules";
import { z } from "zod";

export const EXPORT_FORMAT_V1 = "cloxa.export.v1";
export const EXPORT_FORMAT_V2 = "cloxa.export.v2";
/** The version new exports get. */
export const EXPORT_FORMAT_VERSION = EXPORT_FORMAT_V2;
export const EXPORT_TIMEZONE = "Europe/Brussels";

const int = z.int();
const day = z.iso.date();
const instant = z.iso.datetime();
const localInstant = z.iso.datetime({ offset: true });

const shiftShape = z.strictObject({
  site_id: z.uuid(),
  site_name: z.string(),
  start_utc: instant,
  end_utc: instant.nullable(),
  start_local: localInstant,
  end_local: localInstant.nullable(),
  /** The three durations are null together, and only while the shift is open. */
  break_ms: int.nullable(),
  gross_ms: int.nullable(),
  net_ms: int.nullable(),
  /** A correction added, moved or removed an event of this shift. */
  edited: z.boolean(),
  /** Still running (no clock-out yet) when the export was made. */
  open: z.boolean(),
  /** Crosses midnight in Brussels; the shift belongs to the day it started. */
  overnight: z.boolean(),
});
const durationsOrOpen = (shift: {
  open: boolean;
  break_ms: number | null;
  gross_ms: number | null;
  net_ms: number | null;
}) => {
  const empty = [shift.break_ms, shift.gross_ms, shift.net_ms].filter(
    (value) => value === null,
  ).length;
  return empty === 0 || (empty === 3 && shift.open);
};
const DURATIONS_MESSAGE = "only an open shift leaves its durations empty";

export const exportShiftSchema = shiftShape.refine(durationsOrOpen, DURATIONS_MESSAGE);
export type ExportShift = z.output<typeof exportShiftSchema>;

/** v2: a v1 shift plus the corrections that touched it (approved ones, sorted by request time). */
export const exportShiftV2Schema = shiftShape
  .extend({ correction_ids: z.array(z.uuid()) })
  .refine(durationsOrOpen, DURATIONS_MESSAGE);
export type ExportShiftV2 = z.output<typeof exportShiftV2Schema>;

export const CORRECTION_EVENT_TYPES = [
  "clock_in",
  "clock_out",
  "break_start",
  "break_end",
  "void",
] as const;
export const ACTOR_ROLES = ["owner", "admin", "manager", "employee"] as const;

/**
 * One side of a change. `id` is null for something that was asked but never
 * stored (a rejected request). A removal's new side is a `void` event at the
 * original time.
 */
export const exportCorrectionEventSchema = z.strictObject({
  id: z.uuid().nullable(),
  type: z.enum(CORRECTION_EVENT_TYPES),
  occurred_utc: instant,
  occurred_local: localInstant,
  site_id: z.uuid(),
  site_name: z.string(),
});
export type ExportCorrectionEvent = z.output<typeof exportCorrectionEventSchema>;

/** Name and role, never an e-mail address. Null when the person no longer has an account here. */
export const exportActorSchema = z.strictObject({
  name: z.string().nullable(),
  role: z.enum(ACTOR_ROLES).nullable(),
});
export type ExportActor = z.output<typeof exportActorSchema>;

export const exportCorrectionSchema = z.strictObject({
  id: z.uuid(),
  employee_id: z.uuid(),
  employee_code: z.string().nullable(),
  employee_name: z.string(),
  kind: z.enum(["add", "adjust", "remove"]),
  origin: z.enum(["employee", "manager"]),
  requested_utc: instant,
  requested_local: localInstant,
  requested_by: exportActorSchema,
  /** Null for an anonymised employee. */
  reason: z.string().nullable(),
  decision: z.enum(["approved", "rejected"]),
  decided_utc: instant,
  decided_local: localInstant,
  decided_by: exportActorSchema,
  /** Null when none was given, and for an anonymised employee. */
  decision_note: z.string().nullable(),
  /** Per touched event: what it was and what it became (or would have become). */
  changes: z.array(
    z.strictObject({
      original: exportCorrectionEventSchema.nullable(),
      new: exportCorrectionEventSchema.nullable(),
    }),
  ),
});
export type ExportCorrection = z.output<typeof exportCorrectionSchema>;

const moduleId = z.enum(MODULE_IDS);

/**
 * Per employee-day, the export columns of each module that applies to the
 * person (ADR 008). Present on every row exactly when the header lists
 * `modules`; absent from exports of organizations without modules.
 */
export const exportRowModulesSchema = z.partialRecord(
  moduleId,
  z.record(z.string(), z.union([z.string(), z.int(), z.boolean(), z.null()])),
);
export type ExportRowModules = z.output<typeof exportRowModulesSchema>;

export const exportRowSchema = z.strictObject({
  day,
  employee_id: z.uuid(),
  employee_code: z.string().nullable(),
  employee_name: z.string(),
  shifts: z.array(exportShiftSchema),
  planned_ms: int,
  /** Finished shifts only. */
  worked_net_ms: int,
  /** worked_net_ms - planned_ms. Factual, no judgement. Null while a shift of the day is open. */
  deviation_ms: int.nullable(),
  edited: z.boolean(),
  modules: exportRowModulesSchema.optional(),
});
export type ExportRow = z.output<typeof exportRowSchema>;

export const exportRowV2Schema = exportRowSchema.extend({
  shifts: z.array(exportShiftV2Schema),
  /** Null: not comparable, the person also worked at a site outside the export. */
  planned_ms: int.nullable(),
});
export type ExportRowV2 = z.output<typeof exportRowV2Schema>;

const exportHeader = {
  organization_id: z.uuid(),
  created_by: z.uuid(),
  generated_at: instant,
  period: z.strictObject({ from: day, to: day, timezone: z.literal(EXPORT_TIMEZONE) }),
  /** Null: every site of the organization. */
  site_ids: z.array(z.uuid()).nullable(),
  /** The modules that were on, sorted; absent when none was. */
  modules: z.array(moduleId).min(1).optional(),
  /** Only this interim agency's workers. */
  interim_agency: z
    .string()
    .min(1)
    .max(200)
    .refine((value) => !hasControlCharacter(value))
    .optional(),
};

export const exportContentV1Schema = z.strictObject({
  format_version: z.literal(EXPORT_FORMAT_V1),
  ...exportHeader,
  rows: z.array(exportRowSchema),
});
export type ExportContentV1 = z.output<typeof exportContentV1Schema>;

export const exportContentV2Schema = z
  .strictObject({
    format_version: z.literal(EXPORT_FORMAT_V2),
    ...exportHeader,
    rows: z.array(exportRowV2Schema),
    /**
     * Approved and rejected correction requests that touch the period, ordered
     * by employee (name, id), then request time, then id.
     */
    corrections: z.array(exportCorrectionSchema),
  })
  .superRefine((content, ctx) => {
    content.rows.forEach((row, index) => {
      const plannedNull = row.planned_ms === null;
      const open = row.shifts.some((shift) => shift.open);
      if (
        plannedNull ? row.deviation_ms !== null : row.deviation_ms === null && !open
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["rows", index, "deviation_ms"],
          message: "deviation_ms is null with planned_ms, or while a shift is open",
        });
      } else if (plannedNull && content.site_ids === null) {
        ctx.addIssue({
          code: "custom",
          path: ["rows", index, "planned_ms"],
          message: "only a site-filtered export leaves the plan empty",
        });
      }
    });
  });
export type ExportContentV2 = z.output<typeof exportContentV2Schema>;

/** Any stored export: the version decides the shape. */
export const exportContentSchema = z.discriminatedUnion("format_version", [
  exportContentV1Schema,
  exportContentV2Schema,
]);
export type ExportContent = z.output<typeof exportContentSchema>;
