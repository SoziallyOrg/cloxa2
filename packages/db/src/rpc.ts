/**
 * Typed wrappers for every public RPC, with zod input schemas.
 *
 * Each wrapper parses its input (throws a ZodError on bad input), calls the
 * RPC on the given client and throws an RpcError when the database refuses.
 * The database stays authoritative: these schemas give early, typed feedback
 * and mirror the SQL checks, they never replace them.
 *
 * The client is passed in, so this package has no runtime Supabase import:
 * user-session clients for user RPCs, the secret-key client only for the
 * service_role RPCs (marked below), and only on the server.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import type { Database, Json } from "./database.types";
import { RpcError } from "./errors";
import { ORG_SETTING_BOUNDS, PILOT_EMPLOYEE_RANGES, PILOT_SECTORS } from "./limits";

export { RpcError };

export type CloxaClient = SupabaseClient<Database>;

type Functions = Database["public"]["Functions"];
type Returns<F extends keyof Functions> = Functions[F]["Returns"];
type Row<F extends keyof Functions> =
  Returns<F> extends readonly (infer R)[] ? R : never;

interface RpcResponse<T> {
  data: T | null;
  error: { message: string; code: string; details?: string | null } | null;
}

function unwrap<T>(rpc: string, response: RpcResponse<T>): T {
  if (response.error) throw new RpcError(rpc, response.error);
  if (response.data === null) {
    throw new RpcError(rpc, { message: "empty_response", code: "PGRST" });
  }
  return response.data;
}

function first<T>(rpc: string, rows: readonly T[]): T {
  const [row] = rows;
  if (row === undefined)
    throw new RpcError(rpc, { message: "empty_response", code: "PGRST" });
  return row;
}

/** Adds `key: value` only when value is defined (exactOptionalPropertyTypes). */
function optional<K extends string, V>(
  key: K,
  value: V | undefined,
): Partial<Record<K, V>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, V>);
}

// Shared fields ---------------------------------------------------------------------------

const uuid = z.uuid();
/** ISO 8601 with Z or an explicit offset; the database rejects local times. */
const instant = z.iso.datetime({ offset: true });
const localDate = z.iso.date();
const liveClockType = z.enum(["clock_in", "clock_out", "break_start", "break_end"]);
/** Telework module (ADR 008): only with a clock_in, only when the org enables it. */
export const workLocationSchema = z.enum(["site", "home"]);
export type WorkLocationInput = z.output<typeof workLocationSchema>;
const onlyWithClockIn = (value: { type: string; workLocation?: string | undefined }) =>
  value.workLocation === undefined || value.type === "clock_in";
const onlyWithClockInMessage = {
  message: "a work location only goes with a clock_in",
  path: ["workLocation"],
};
const shortText = (max: number) => z.string().trim().min(1).max(max);

/** The allowed employee statutes: the database's `private.is_valid_statute` list. */
export const statuteValues = [
  "bediende",
  "arbeider",
  "student",
  "flexi",
  "interim",
  "other",
] as const;
export type Statute = (typeof statuteValues)[number];
const statute = z.enum(statuteValues);
const uniqueIds = (ids: readonly string[]) => new Set(ids).size === ids.length;

// Live clocking ----------------------------------------------------------------------------

export const clockInput = z
  .strictObject({
    type: liveClockType,
    idempotencyKey: uuid,
    siteId: uuid,
    clientCapturedAt: instant.optional(),
    workLocation: workLocationSchema.optional(),
  })
  .refine(onlyWithClockIn, onlyWithClockInMessage);
export type ClockInput = z.input<typeof clockInput>;

export async function clock(
  client: CloxaClient,
  input: ClockInput,
): Promise<Returns<"rpc_clock">> {
  const parsed = clockInput.parse(input);
  return unwrap(
    "rpc_clock",
    await client.rpc("rpc_clock", {
      p_type: parsed.type,
      p_idempotency_key: parsed.idempotencyKey,
      p_site_id: parsed.siteId,
      ...optional("p_client_captured_at", parsed.clientCapturedAt),
      ...optional("p_work_location", parsed.workLocation),
    }),
  );
}

export async function myStatus(client: CloxaClient): Promise<Returns<"rpc_my_status">> {
  return unwrap("rpc_my_status", await client.rpc("rpc_my_status"));
}

// Offline clocking (ADR 006) ---------------------------------------------------------------

export const clockOfflineInput = z
  .strictObject({
    type: liveClockType,
    idempotencyKey: uuid,
    siteId: uuid,
    capturedAt: instant,
    workLocation: workLocationSchema.optional(),
  })
  .refine(onlyWithClockIn, onlyWithClockInMessage);
export type ClockOfflineInput = z.input<typeof clockOfflineInput>;

export type ClockOfflineResult =
  | {
      outcome: "recorded";
      eventId: string;
      /**
       * Synced later than the org's offline_max_skew_minutes: recorded at the
       * server time, with a pending adjust request to the captured time
       * (null when the pending cap left none). Absent for an on-time event.
       */
      late?: { correctionId: string | null };
    }
  | {
      outcome: "correction_requested";
      correctionId: string;
      /** outside_window, offline_skew, later_event_exists, invalid_transition or site_not_assigned. */
      reason: string | null;
    }
  | {
      outcome: "rejected";
      /** offline_disabled, captured_in_future, captured_too_old, site_inactive, time_conflict or too_many_pending. */
      reason: string;
    };

/** The row with the SQL nulls the generated types leave out. */
interface ClockOfflineRow {
  outcome: string;
  event_id: string | null;
  correction_id: string | null;
  reason: string | null;
}

/**
 * Syncs one queued clock action. Outcomes are values; bad input, foreign
 * sites and a reused key still throw an RpcError.
 */
export async function clockOffline(
  client: CloxaClient,
  input: ClockOfflineInput,
): Promise<ClockOfflineResult> {
  const parsed = clockOfflineInput.parse(input);
  const rows: readonly ClockOfflineRow[] = unwrap(
    "rpc_clock_offline",
    await client.rpc("rpc_clock_offline", {
      p_type: parsed.type,
      p_idempotency_key: parsed.idempotencyKey,
      p_site_id: parsed.siteId,
      p_client_captured_at: parsed.capturedAt,
      ...optional("p_work_location", parsed.workLocation),
    }),
  );
  const row = first("rpc_clock_offline", rows);
  if (row.outcome === "recorded" && row.event_id) {
    return row.reason === "offline_skew"
      ? {
          outcome: "recorded",
          eventId: row.event_id,
          late: { correctionId: row.correction_id },
        }
      : { outcome: "recorded", eventId: row.event_id };
  }
  if (row.outcome === "correction_requested" && row.correction_id) {
    return {
      outcome: "correction_requested",
      correctionId: row.correction_id,
      reason: row.reason,
    };
  }
  if (row.outcome === "rejected") {
    return { outcome: "rejected", reason: row.reason ?? "rejected" };
  }
  throw new RpcError("rpc_clock_offline", {
    message: "unexpected_outcome",
    code: "PGRST",
  });
}

export const verifyChainsInput = z.strictObject({ organizationId: uuid });
export type VerifyChainsInput = z.input<typeof verifyChainsInput>;

/** Owner only, fresh MFA. Null ids mean the chain verified. */
export async function verifyChains(
  client: CloxaClient,
  input: VerifyChainsInput,
): Promise<Row<"rpc_verify_chains">> {
  const parsed = verifyChainsInput.parse(input);
  const rows = unwrap(
    "rpc_verify_chains",
    await client.rpc("rpc_verify_chains", { p_org: parsed.organizationId }),
  );
  return first("rpc_verify_chains", rows);
}

// Schedules --------------------------------------------------------------------------------

const MINUTES = /^([01]\d|2[0-3]):([0-5]\d)$/;

function minutes(value: string): number {
  if (value === "24:00") return 1440;
  const match = MINUTES.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : Number.NaN;
}

const scheduleBlock = z.strictObject({
  start: z.string().regex(MINUTES),
  end: z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/),
});

/** Sorted, non-overlapping, non-empty blocks; only the last may cross midnight (end < start). */
const scheduleBlocks = z
  .array(scheduleBlock)
  .max(6)
  .refine(
    (blocks) => {
      let previousEnd = -1;
      let crossed = false;
      for (const block of blocks) {
        const start = minutes(block.start);
        const end = minutes(block.end);
        if (crossed || start === end || start < previousEnd) return false;
        crossed = end < start;
        previousEnd = end;
      }
      return true;
    },
    {
      message:
        "blocks must be sorted, non-overlapping and only the last may cross midnight",
    },
  );

export const schedulePatternSchema = z
  .strictObject({
    mon: scheduleBlocks.optional(),
    tue: scheduleBlocks.optional(),
    wed: scheduleBlocks.optional(),
    thu: scheduleBlocks.optional(),
    fri: scheduleBlocks.optional(),
    sat: scheduleBlocks.optional(),
    sun: scheduleBlocks.optional(),
    exceptions: z
      .array(z.strictObject({ date: localDate, blocks: scheduleBlocks }))
      .max(100)
      .refine((items) => uniqueIds(items.map((item) => item.date)), {
        message: "exception dates must be unique",
      })
      .optional(),
  })
  // The database measures its own (slightly longer) jsonb text; it has the last word.
  .refine(
    (pattern) => new TextEncoder().encode(JSON.stringify(pattern)).length <= 16_384,
    {
      message: "pattern is too large",
    },
  );
export type SchedulePattern = z.output<typeof schedulePatternSchema>;

export const setScheduleInput = z.strictObject({
  employeeId: uuid,
  validFrom: localDate,
  pattern: schedulePatternSchema,
  /** Only the day `validFrom` (its exception), not a new weekly schedule. */
  dayChange: z.boolean().optional(),
});
export type SetScheduleInput = z.input<typeof setScheduleInput>;

/** Privileged, fresh MFA. Appends a new version; nothing is overwritten. */
export async function setSchedule(
  client: CloxaClient,
  input: SetScheduleInput,
): Promise<Returns<"rpc_set_schedule">> {
  const parsed = setScheduleInput.parse(input);
  return unwrap(
    "rpc_set_schedule",
    await client.rpc("rpc_set_schedule", {
      p_employee_id: parsed.employeeId,
      p_valid_from: parsed.validFrom,
      p_pattern: parsed.pattern as Json,
      ...(parsed.dayChange ? { p_day_change: true } : {}),
    }),
  );
}

const DAY_MS = 86_400_000;

export const scheduleForInput = z
  .strictObject({ employeeId: uuid, from: localDate, to: localDate })
  .refine(
    ({ from, to }) => {
      const days =
        (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS;
      return days >= 0 && days <= 92;
    },
    { message: "range must be 1 to 93 days", path: ["to"] },
  );
export type ScheduleForInput = z.input<typeof scheduleForInput>;

/** Planned blocks per local day as instants, expanded in the organization timezone. */
export async function scheduleFor(
  client: CloxaClient,
  input: ScheduleForInput,
): Promise<Returns<"rpc_schedule_for">> {
  const parsed = scheduleForInput.parse(input);
  return unwrap(
    "rpc_schedule_for",
    await client.rpc("rpc_schedule_for", {
      p_employee_id: parsed.employeeId,
      p_from: parsed.from,
      p_to: parsed.to,
    }),
  );
}

/** At most this many employees per rpc_schedules_for call (the database refuses more). */
export const SCHEDULES_FOR_MAX_EMPLOYEES = 500;

export const schedulesForInput = z
  .strictObject({
    organizationId: uuid,
    employeeIds: z.array(uuid).max(SCHEDULES_FOR_MAX_EMPLOYEES),
    from: localDate,
    to: localDate,
  })
  .refine(
    ({ from, to }) => {
      const days =
        (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS;
      return days >= 0 && days <= 92;
    },
    { message: "range must be 1 to 93 days", path: ["to"] },
  );
export type SchedulesForInput = z.input<typeof schedulesForInput>;

/** Rows per request; never more than PostgREST's max_rows (supabase/config.toml). */
const SCHEDULE_PAGE_ROWS = 1000;

export interface EmployeePlannedBlock {
  employeeId: string;
  day: string;
  startAt: string;
  endAt: string;
}

/**
 * Planned blocks of many employees in one call (same expansion as scheduleFor).
 * The database only returns employees the caller may see and drops the rest
 * silently; rows come back per employee, ordered by start. PostgREST cuts a
 * response at max_rows without an error, so this reads page after page until
 * one comes back short.
 */
export async function schedulesFor(
  client: CloxaClient,
  input: SchedulesForInput,
): Promise<EmployeePlannedBlock[]> {
  const parsed = schedulesForInput.parse(input);
  const readPage = async (offset: number) =>
    unwrap(
      "rpc_schedules_for",
      await client
        .rpc("rpc_schedules_for", {
          p_organization_id: parsed.organizationId,
          p_employee_ids: parsed.employeeIds,
          p_from: parsed.from,
          p_to: parsed.to,
        })
        // A total order, so a page boundary never repeats or skips a row.
        .order("employee_id")
        .order("start_at")
        .order("end_at")
        .range(offset, offset + SCHEDULE_PAGE_ROWS - 1),
    );
  const rows = await readPage(0);
  let page = rows;
  while (page.length === SCHEDULE_PAGE_ROWS) {
    page = await readPage(rows.length);
    rows.push(...page);
  }
  return rows.map((row) => ({
    employeeId: row.employee_id,
    day: row.day,
    startAt: row.start_at,
    endAt: row.end_at,
  }));
}

export const lastClockEventsInput = z.strictObject({
  organizationId: uuid,
  employeeIds: z.array(uuid).max(SCHEDULES_FOR_MAX_EMPLOYEES),
  since: instant,
});
export type LastClockEventsInput = z.input<typeof lastClockEventsInput>;

/**
 * The newest clock event time per visible employee since `since` (one row each,
 * none for people without an event since then). The database drops employees
 * the caller may not see silently.
 */
export async function lastClockEvents(
  client: CloxaClient,
  input: LastClockEventsInput,
): Promise<{ employeeId: string; occurredAt: string }[]> {
  const parsed = lastClockEventsInput.parse(input);
  const rows = unwrap(
    "rpc_last_clock_events",
    await client.rpc("rpc_last_clock_events", {
      p_organization_id: parsed.organizationId,
      p_employee_ids: parsed.employeeIds,
      p_since: parsed.since,
    }),
  );
  return rows.map((row) => ({
    employeeId: row.employee_id,
    occurredAt: row.occurred_at,
  }));
}

// Corrections ------------------------------------------------------------------------------

/** Free text for the decider only. UI warns: no medical details. */
const reason = shortText(280);

/** Proposed instants must strictly increase in proposal order (the database also rejects ties with existing events). */
const increasing = (events: readonly { occurredAt: string }[]) =>
  events.every(
    (event, index) =>
      index === 0 ||
      Date.parse(event.occurredAt) > Date.parse(events[index - 1]?.occurredAt ?? ""),
  );
const increasingMessage = { message: "proposed times must strictly increase" };

const addCorrection = z.strictObject({
  kind: z.literal("add"),
  events: z
    .array(z.strictObject({ type: liveClockType, occurredAt: instant, siteId: uuid }))
    .min(1)
    .max(8)
    .refine(increasing, increasingMessage),
  reason,
});
const adjustCorrection = z.strictObject({
  kind: z.literal("adjust"),
  events: z
    .array(z.strictObject({ targetEventId: uuid, occurredAt: instant }))
    .min(1)
    .max(10)
    .refine((events) => uniqueIds(events.map((event) => event.targetEventId)), {
      message: "each event can be adjusted once",
    })
    .refine(increasing, increasingMessage),
  reason,
});
const removeCorrection = z.strictObject({
  kind: z.literal("remove"),
  targetEventIds: z.array(uuid).min(1).max(10).refine(uniqueIds, {
    message: "each event can be removed once",
  }),
  reason,
});

export const requestCorrectionInput = z.discriminatedUnion("kind", [
  addCorrection,
  adjustCorrection,
  removeCorrection,
]);
export type RequestCorrectionInput = z.input<typeof requestCorrectionInput>;

/** The RPC arguments both correction paths share. */
function correctionArgs(parsed: z.output<typeof requestCorrectionInput>): {
  p_kind: string;
  p_target_event_ids: string[];
  p_proposed: Json;
  p_reason: string;
} {
  let targets: string[];
  let proposed: Json;
  switch (parsed.kind) {
    case "add":
      targets = [];
      proposed = {
        events: parsed.events.map((event) => ({
          type: event.type,
          occurred_at: event.occurredAt,
          site_id: event.siteId,
        })),
      };
      break;
    case "adjust":
      targets = parsed.events.map((event) => event.targetEventId);
      proposed = {
        events: parsed.events.map((event) => ({
          target_event_id: event.targetEventId,
          occurred_at: event.occurredAt,
        })),
      };
      break;
    case "remove":
      targets = parsed.targetEventIds;
      proposed = {};
      break;
  }

  return {
    p_kind: parsed.kind,
    p_target_event_ids: targets,
    p_proposed: proposed,
    p_reason: parsed.reason,
  };
}

/** Employee, for their own effective events only. */
export async function requestCorrection(
  client: CloxaClient,
  input: RequestCorrectionInput,
): Promise<Returns<"rpc_request_correction">> {
  const parsed = requestCorrectionInput.parse(input);
  return unwrap(
    "rpc_request_correction",
    await client.rpc("rpc_request_correction", correctionArgs(parsed)),
  );
}

/**
 * A correction a manager records for an employee (ADR 010): the same proposal
 * as an employee request plus the employee, and a reason that is always
 * required. The employee sees the reason.
 */
export const managerCorrectInput = z.discriminatedUnion("kind", [
  addCorrection.extend({ employeeId: uuid }),
  adjustCorrection.extend({ employeeId: uuid }),
  removeCorrection.extend({ employeeId: uuid }),
]);
export type ManagerCorrectInput = z.input<typeof managerCorrectInput>;

/**
 * Privileged, fresh MFA, manager-scoped; a manager or admin never corrects
 * their own record. Approved and appended in one transaction: the returned
 * row is `approved` with `origin: "manager"`, or the call throws and nothing
 * was written.
 */
export async function managerCorrect(
  client: CloxaClient,
  input: ManagerCorrectInput,
): Promise<Returns<"rpc_manager_correct">> {
  const parsed = managerCorrectInput.parse(input);
  return unwrap(
    "rpc_manager_correct",
    await client.rpc("rpc_manager_correct", {
      p_employee_id: parsed.employeeId,
      ...correctionArgs(parsed),
    }),
  );
}

export const withdrawCorrectionInput = z.strictObject({ id: uuid });
export type WithdrawCorrectionInput = z.input<typeof withdrawCorrectionInput>;

export async function withdrawCorrection(
  client: CloxaClient,
  input: WithdrawCorrectionInput,
): Promise<Returns<"rpc_withdraw_correction">> {
  const parsed = withdrawCorrectionInput.parse(input);
  return unwrap(
    "rpc_withdraw_correction",
    await client.rpc("rpc_withdraw_correction", { p_id: parsed.id }),
  );
}

export const managerCorrectionAuthorsInput = z.strictObject({
  ids: z.array(uuid).max(20),
});
export type ManagerCorrectionAuthorsInput = z.input<
  typeof managerCorrectionAuthorsInput
>;

export interface ManagerCorrectionAuthor {
  correctionId: string;
  /** Null when the manager is anonymised or has no employee row. */
  authorName: string | null;
}

/**
 * Who changed the caller's hours (P47): the author's name for the caller's own
 * approved manager corrections, nothing for anyone else's. A change the caller
 * made to their own record gives no row.
 */
export async function managerCorrectionAuthors(
  client: CloxaClient,
  input: ManagerCorrectionAuthorsInput,
): Promise<ManagerCorrectionAuthor[]> {
  const parsed = managerCorrectionAuthorsInput.parse(input);
  const rows = unwrap(
    "rpc_manager_correction_authors",
    await client.rpc("rpc_manager_correction_authors", { p_ids: parsed.ids }),
  );
  return rows.map((row) => ({
    correctionId: row.correction_id,
    authorName: row.author_name ?? null,
  }));
}

export const decideCorrectionInput = z.strictObject({
  id: uuid,
  decision: z.enum(["approved", "rejected"]),
  note: shortText(280).optional(),
});
export type DecideCorrectionInput = z.input<typeof decideCorrectionInput>;

/** Privileged, fresh MFA, manager-scoped; a manager never decides their own request. */
export async function decideCorrection(
  client: CloxaClient,
  input: DecideCorrectionInput,
): Promise<Returns<"rpc_decide_correction">> {
  const parsed = decideCorrectionInput.parse(input);
  return unwrap(
    "rpc_decide_correction",
    await client.rpc("rpc_decide_correction", {
      p_id: parsed.id,
      p_decision: parsed.decision,
      ...optional("p_note", parsed.note),
    }),
  );
}

// Auth attempt limiting (service_role) -----------------------------------------------------

/**
 * Lowercase hex keyed hash (HMAC-SHA256 on the server) of the normalised email,
 * the client IP, a login flow or a user id. Never the raw value.
 */
const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);
const bytea = (hex: string) => `\\x${hex}`;

/** Null when no trusted proxy vouches for the client IP: IP-keyed rules are skipped. */
const ipHash = sha256Hex.nullable();

export const authAttemptInput = z.discriminatedUnion("kind", [
  /**
   * Sending a code: 3 per email + IP pair and 20 per IP per 15 minutes (only
   * when the IP is known), 10 per email per hour. `pairHash` is present
   * exactly when `ipHash` is.
   */
  z
    .strictObject({
      kind: z.literal("otp_request"),
      emailHash: sha256Hex,
      ipHash,
      pairHash: sha256Hex.nullable(),
    })
    .refine((value) => (value.ipHash === null) === (value.pairHash === null), {
      message: "pairHash must be set exactly when ipHash is",
    }),
  /** Checking an email code: 5 failures per flow (email + per-flow nonce), 30 per IP per 15 minutes. */
  z.strictObject({
    kind: z.literal("otp_verify"),
    emailHash: sha256Hex,
    flowHash: sha256Hex,
    ipHash,
  }),
  /**
   * Before posting an email link: a check only, nothing is recorded. Blocked
   * after 30 failures per IP per 15 minutes, or `paused` for everyone after
   * 300 failures per 10 minutes. Record failures with `authLinkFailure`.
   */
  z.strictObject({ kind: z.literal("link_verify"), ipHash }),
  /** Checking a TOTP code: 5 failures per user, then a 15-minute block. */
  z.strictObject({ kind: z.literal("totp_verify"), userHash: sha256Hex }),
]);
export type AuthAttemptInput = z.input<typeof authAttemptInput>;

export interface AuthAttemptResult {
  allowed: boolean;
  retryAfterSeconds: number;
  /** Link sign-in is paused for everyone (the global link-failure ceiling). */
  paused: boolean;
  /** The limit of the IP was reached: depends on the IP only, never on the address. */
  network: boolean;
}

/**
 * service_role only (secret-key client). Call before each OTP request and
 * each code, link or TOTP verification; a blocked attempt is not recorded.
 */
export async function authAttempt(
  client: CloxaClient,
  input: AuthAttemptInput,
): Promise<AuthAttemptResult> {
  const parsed = authAttemptInput.parse(input);
  const hex = (value: string | null | undefined) =>
    value === undefined || value === null ? null : bytea(value);
  const args = {
    p_kind: parsed.kind,
    p_email_hash: hex("emailHash" in parsed ? parsed.emailHash : undefined),
    p_ip_hash: hex("ipHash" in parsed ? parsed.ipHash : undefined),
    p_subject_hash: hex(
      parsed.kind === "otp_request"
        ? parsed.pairHash
        : parsed.kind === "otp_verify"
          ? parsed.flowHash
          : parsed.kind === "totp_verify"
            ? parsed.userHash
            : undefined,
    ),
  };
  const rows = unwrap(
    "rpc_auth_attempt",
    // The generated types don't model SQL nulls for these arguments.
    await client.rpc("rpc_auth_attempt", args as Functions["rpc_auth_attempt"]["Args"]),
  );
  const row = first("rpc_auth_attempt", rows);
  return {
    allowed: row.allowed,
    retryAfterSeconds: row.retry_after,
    paused: row.paused,
    // Missing on the schema of the previous release.
    network: Boolean(row.network),
  };
}

export const authLinkFailureInput = z.strictObject({ ipHash });
export type AuthLinkFailureInput = z.input<typeof authLinkFailureInput>;

/** service_role only. Call after an email link was refused; never after a success. */
export async function authLinkFailure(
  client: CloxaClient,
  input: AuthLinkFailureInput,
): Promise<void> {
  const parsed = authLinkFailureInput.parse(input);
  const { error } = await client.rpc("rpc_auth_link_failure", {
    p_ip_hash: parsed.ipHash === null ? null : bytea(parsed.ipHash),
  } as Functions["rpc_auth_link_failure"]["Args"]);
  if (error) throw new RpcError("rpc_auth_link_failure", error);
}

/** The email hash after a code or link, the user hash after TOTP. */
export const authAttemptResetInput = z.strictObject({ emailHash: sha256Hex });
export type AuthAttemptResetInput = z.input<typeof authAttemptResetInput>;

/** The user hash of a TOTP check. */
export const authAttemptUndoInput = z.strictObject({ userHash: sha256Hex });
export type AuthAttemptUndoInput = z.input<typeof authAttemptUndoInput>;

/** service_role only. Takes back the newest TOTP attempt, when it was never checked. */
export async function authAttemptUndo(
  client: CloxaClient,
  input: AuthAttemptUndoInput,
): Promise<void> {
  const parsed = authAttemptUndoInput.parse(input);
  const { error } = await client.rpc("rpc_auth_attempt_undo", {
    p_subject_hash: bytea(parsed.userHash),
  });
  if (error) throw new RpcError("rpc_auth_attempt_undo", error);
}

/** service_role only. Call after a successful verification. */
export async function authAttemptReset(
  client: CloxaClient,
  input: AuthAttemptResetInput,
): Promise<void> {
  const parsed = authAttemptResetInput.parse(input);
  const { error } = await client.rpc("rpc_auth_attempt_reset", {
    p_email_hash: bytea(parsed.emailHash),
  });
  if (error) throw new RpcError("rpc_auth_attempt_reset", error);
}

// Onboarding and members -------------------------------------------------------------------

export const adminCreateOrganizationInput = z.strictObject({
  name: shortText(200),
  ownerUserId: uuid,
  ownerDisplayName: shortText(200).optional(),
});
export type AdminCreateOrganizationInput = z.input<typeof adminCreateOrganizationInput>;

/** service_role only. */
export async function adminCreateOrganization(
  client: CloxaClient,
  input: AdminCreateOrganizationInput,
): Promise<Row<"rpc_admin_create_organization">> {
  const parsed = adminCreateOrganizationInput.parse(input);
  const rows = unwrap(
    "rpc_admin_create_organization",
    await client.rpc("rpc_admin_create_organization", {
      p_name: parsed.name,
      p_owner_user_id: parsed.ownerUserId,
      ...optional("p_owner_display_name", parsed.ownerDisplayName),
    }),
  );
  return first("rpc_admin_create_organization", rows);
}

// Pilot requests (ADR 009) -----------------------------------------------------------------

export const submitPilotRequestInput = z.strictObject({
  companyName: shortText(200),
  /** Normalised (`BE0123456749`); the database also checks the mod-97 digits. */
  vatNumber: z.string().regex(/^BE[01][0-9]{9}$/),
  contactName: shortText(200),
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  phone: z.string().trim().max(40).optional(),
  employeeRange: z.enum(PILOT_EMPLOYEE_RANGES),
  sector: z.enum(PILOT_SECTORS),
  message: z.string().trim().max(1000).optional(),
  consent: z.literal(true),
  emailHash: sha256Hex,
  ipHash,
});
export type SubmitPilotRequestInput = z.input<typeof submitPilotRequestInput>;

/**
 * service_role only, after Turnstile and the honeypot. Returns the id of the
 * stored request, or null when rate limited: callers must answer the same for
 * both.
 */
export async function submitPilotRequest(
  client: CloxaClient,
  input: SubmitPilotRequestInput,
): Promise<string | null> {
  const parsed = submitPilotRequestInput.parse(input);
  const args = {
    p_company_name: parsed.companyName,
    p_vat_number: parsed.vatNumber,
    p_contact_name: parsed.contactName,
    p_email: parsed.email,
    p_phone: parsed.phone || null,
    p_employee_range: parsed.employeeRange,
    p_sector: parsed.sector,
    p_message: parsed.message || null,
    p_consent: parsed.consent,
    p_email_hash: bytea(parsed.emailHash),
    p_ip_hash: parsed.ipHash === null ? null : bytea(parsed.ipHash),
  };
  // The generated types don't model SQL nulls for these arguments.
  const response = await client.rpc(
    "rpc_submit_pilot_request",
    args as Functions["rpc_submit_pilot_request"]["Args"],
  );
  // A null result is the rate-limited answer, not a failure: no unwrap.
  if (response.error) throw new RpcError("rpc_submit_pilot_request", response.error);
  return response.data;
}

export const inviteMemberInput = z.strictObject({
  organizationId: uuid,
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  // Managers may only invite employees; the database enforces it.
  role: z.enum(["admin", "manager", "employee"]),
  displayName: shortText(200),
  siteIds: z.array(uuid).max(50).refine(uniqueIds, { error: "sites must be unique" }),
  employeeCode: shortText(64).optional(),
  statute: statute.optional(),
  language: z
    .string()
    .regex(/^[a-z]{2}(-[A-Z]{2})?$/)
    .optional(),
});
export type InviteMemberInput = z.input<typeof inviteMemberInput>;

/** Privileged, fresh MFA (the inviter's own session). Returns the invitation id. */
export async function inviteMember(
  client: CloxaClient,
  input: InviteMemberInput,
): Promise<string> {
  const parsed = inviteMemberInput.parse(input);
  return unwrap(
    "rpc_invite_member",
    await client.rpc("rpc_invite_member", {
      p_org: parsed.organizationId,
      p_email: parsed.email,
      p_role: parsed.role,
      p_display_name: parsed.displayName,
      p_site_ids: parsed.siteIds,
      ...optional("p_employee_code", parsed.employeeCode),
      ...optional("p_statute", parsed.statute),
      ...optional("p_language", parsed.language),
    }),
  );
}

// Name, code, statute and sites are the record's own: none of them is input here.
export const inviteExistingEmployeeInput = z.strictObject({
  employeeId: uuid,
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  // Managers may only invite employees; the database enforces it.
  role: z.enum(["admin", "manager", "employee"]).optional(),
});
export type InviteExistingEmployeeInput = z.input<typeof inviteExistingEmployeeInput>;

/**
 * Privileged, fresh MFA: invite an e-mail address to log in on an existing employee
 * row (a person without a login and without an open invitation). Returns the
 * invitation id.
 */
export async function inviteExistingEmployee(
  client: CloxaClient,
  input: InviteExistingEmployeeInput,
): Promise<string> {
  const parsed = inviteExistingEmployeeInput.parse(input);
  return unwrap(
    "rpc_invite_existing_employee",
    await client.rpc("rpc_invite_existing_employee", {
      p_employee_id: parsed.employeeId,
      p_email: parsed.email,
      ...optional("p_role", parsed.role),
    }),
  );
}

export const revokeInvitationInput = z.strictObject({ id: uuid });
export type RevokeInvitationInput = z.input<typeof revokeInvitationInput>;

/** Privileged, fresh MFA: owners and admins revoke any open invitation, a manager only their own. */
export async function revokeInvitation(
  client: CloxaClient,
  input: RevokeInvitationInput,
): Promise<void> {
  const parsed = revokeInvitationInput.parse(input);
  const { error } = await client.rpc("rpc_revoke_invitation", { p_id: parsed.id });
  if (error) throw new RpcError("rpc_revoke_invitation", error);
}

export const linkInvitedUserInput = z.strictObject({
  invitationId: uuid,
  userId: uuid,
});
export type LinkInvitedUserInput = z.input<typeof linkInvitedUserInput>;

/**
 * service_role only, once the login exists (auth.admin.createUser). Returns the membership
 * id. Refused for revoked or expired (7 days) invitations.
 */
export async function linkInvitedUser(
  client: CloxaClient,
  input: LinkInvitedUserInput,
): Promise<string> {
  const parsed = linkInvitedUserInput.parse(input);
  return unwrap(
    "rpc_link_invited_user",
    await client.rpc("rpc_link_invited_user", {
      p_invitation_id: parsed.invitationId,
      p_user_id: parsed.userId,
    }),
  );
}

/** The invited user, after first login. Returns the memberships it activated. */
export async function acceptMembership(
  client: CloxaClient,
): Promise<Returns<"rpc_accept_membership">> {
  return unwrap("rpc_accept_membership", await client.rpc("rpc_accept_membership"));
}

// Staff, employees, sites and invitations (ADR 012) ------------------------------------------

export const createStaffInput = z.strictObject({
  organizationId: uuid,
  displayName: shortText(200),
  employeeCode: shortText(64).optional(),
  /** Kiosk-only staff clock somewhere: at least one site. */
  siteIds: z
    .array(uuid)
    .min(1)
    .max(50)
    .refine(uniqueIds, { error: "sites must be unique" }),
  /** Omitted: the database default ('other'). */
  statute: statute.optional(),
});
export type CreateStaffInput = z.input<typeof createStaffInput>;

/**
 * Privileged, fresh MFA: adds a person without a login (clocks on the kiosk).
 * Managers only on sites they manage. Returns the employee id.
 */
export async function createStaff(
  client: CloxaClient,
  input: CreateStaffInput,
): Promise<string> {
  const parsed = createStaffInput.parse(input);
  return unwrap(
    "rpc_create_staff",
    await client.rpc("rpc_create_staff", {
      p_org: parsed.organizationId,
      p_display_name: parsed.displayName,
      p_site_ids: parsed.siteIds,
      ...optional("p_employee_code", parsed.employeeCode),
      ...optional("p_statute", parsed.statute),
    }),
  );
}

export const updateEmployeeInput = z.strictObject({
  employeeId: uuid,
  displayName: shortText(200),
  /** Omitted: the person has no code (an existing code is cleared). */
  employeeCode: shortText(64).optional(),
  /** The active sites the person clocks at. A manager must name managed sites. */
  siteIds: z.array(uuid).max(50).refine(uniqueIds, { error: "sites must be unique" }),
});
export type UpdateEmployeeInput = z.input<typeof updateEmployeeInput>;

/**
 * Privileged, fresh MFA, scoped like `setEmployeePin`: name, code and sites.
 * Refused once the person left. Role and statute are not changed here
 * (see `setEmployeeStatute`).
 */
export async function updateEmployee(
  client: CloxaClient,
  input: UpdateEmployeeInput,
): Promise<void> {
  const parsed = updateEmployeeInput.parse(input);
  const { error } = await client.rpc("rpc_update_employee", {
    p_employee_id: parsed.employeeId,
    p_display_name: parsed.displayName,
    // An empty code means "none": the database turns it into null.
    p_employee_code: parsed.employeeCode ?? "",
    p_site_ids: parsed.siteIds,
  });
  if (error) throw new RpcError("rpc_update_employee", error);
}

export const setEmployeeStatuteInput = z.strictObject({
  employeeId: uuid,
  statute,
});
export type SetEmployeeStatuteInput = z.input<typeof setEmployeeStatuteInput>;

/**
 * Privileged, fresh MFA, scoped like `updateEmployee`: changes the statute of
 * the whole record (no history; counters are indicative) and audits it. Module
 * data is kept. Refused once the person left. A no-op when unchanged.
 */
export async function setEmployeeStatute(
  client: CloxaClient,
  input: SetEmployeeStatuteInput,
): Promise<void> {
  const parsed = setEmployeeStatuteInput.parse(input);
  const { error } = await client.rpc("rpc_set_employee_statute", {
    p_employee_id: parsed.employeeId,
    p_statute: parsed.statute,
  });
  if (error) throw new RpcError("rpc_set_employee_statute", error);
}

/** The roles an owner/admin can give: never `owner` (ownership moves by operator). */
export const assignableRoles = ["admin", "manager", "employee"] as const;
export type AssignableRole = (typeof assignableRoles)[number];

export const changeMemberRoleInput = z.strictObject({
  employeeId: uuid,
  role: z.enum(assignableRoles),
});
export type ChangeMemberRoleInput = z.input<typeof changeMemberRoleInput>;

/**
 * Owner or admin, fresh MFA: changes the role of an active member. The owner
 * sets admin, manager or employee; an admin only switches employee and manager;
 * nobody changes their own role or an owner. Promotion to manager seeds the
 * managed sites from the person's own sites; any role change deletes the old
 * managed sites. Audited; a no-op when unchanged.
 */
export async function changeMemberRole(
  client: CloxaClient,
  input: ChangeMemberRoleInput,
): Promise<void> {
  const parsed = changeMemberRoleInput.parse(input);
  const { error } = await client.rpc("rpc_change_member_role", {
    p_employee_id: parsed.employeeId,
    p_role: parsed.role,
  });
  if (error) throw new RpcError("rpc_change_member_role", error);
}

export const setManagerSitesInput = z.strictObject({
  employeeId: uuid,
  siteIds: z
    .array(uuid)
    .min(1)
    .max(50)
    .refine(uniqueIds, { error: "sites must be unique" }),
});
export type SetManagerSitesInput = z.input<typeof setManagerSitesInput>;

/**
 * Owner or admin, fresh MFA: replaces the active sites an active manager
 * manages (at least one). Audited with site ids only; a no-op when unchanged.
 */
export async function setManagerSites(
  client: CloxaClient,
  input: SetManagerSitesInput,
): Promise<void> {
  const parsed = setManagerSitesInput.parse(input);
  const { error } = await client.rpc("rpc_set_manager_sites", {
    p_employee_id: parsed.employeeId,
    p_site_ids: parsed.siteIds,
  });
  if (error) throw new RpcError("rpc_set_manager_sites", error);
}

export const createSiteInput = z.strictObject({
  organizationId: uuid,
  name: shortText(200),
});
export type CreateSiteInput = z.input<typeof createSiteInput>;

/** Owner or admin, fresh MFA. Returns the new site id. */
export async function createSite(
  client: CloxaClient,
  input: CreateSiteInput,
): Promise<string> {
  const parsed = createSiteInput.parse(input);
  return unwrap(
    "rpc_create_site",
    await client.rpc("rpc_create_site", {
      p_org: parsed.organizationId,
      p_name: parsed.name,
    }),
  );
}

export const updateSiteInput = z.strictObject({
  siteId: uuid,
  name: shortText(200),
  active: z.boolean(),
});
export type UpdateSiteInput = z.input<typeof updateSiteInput>;

/**
 * Owner or admin, fresh MFA: rename, deactivate or reactivate. The last active
 * site and a site with someone clocked in cannot be deactivated.
 */
export async function updateSite(
  client: CloxaClient,
  input: UpdateSiteInput,
): Promise<void> {
  const parsed = updateSiteInput.parse(input);
  const { error } = await client.rpc("rpc_update_site", {
    p_site_id: parsed.siteId,
    p_name: parsed.name,
    p_active: parsed.active,
  });
  if (error) throw new RpcError("rpc_update_site", error);
}

export const resendInvitationInput = z.strictObject({ id: uuid });
export type ResendInvitationInput = z.input<typeof resendInvitationInput>;

/**
 * Privileged, fresh MFA, same scope as revoking: renews an open invitation for
 * 7 days (at most once a minute) and returns its e-mail, for the server to mail.
 */
export async function resendInvitation(
  client: CloxaClient,
  input: ResendInvitationInput,
): Promise<string> {
  const parsed = resendInvitationInput.parse(input);
  return unwrap(
    "rpc_resend_invitation",
    await client.rpc("rpc_resend_invitation", { p_id: parsed.id }),
  );
}

export const invitedAuthUserIdInput = z.strictObject({ invitationId: uuid });
export type InvitedAuthUserIdInput = z.input<typeof invitedAuthUserIdInput>;

/**
 * service_role only: the existing auth user behind an open, unexpired
 * invitation's e-mail, or null. For `email_exists` from createUser.
 */
export async function invitedAuthUserId(
  client: CloxaClient,
  input: InvitedAuthUserIdInput,
): Promise<string | null> {
  const parsed = invitedAuthUserIdInput.parse(input);
  const { data, error } = await client.rpc("rpc_invited_auth_user_id", {
    p_invitation_id: parsed.invitationId,
  });
  if (error) throw new RpcError("rpc_invited_auth_user_id", error);
  return data;
}

export const confirmInvitationResentInput = z.strictObject({ id: uuid });
export type ConfirmInvitationResentInput = z.input<typeof confirmInvitationResentInput>;

/**
 * Privileged, fresh MFA, same scope as the resend: call it once the mail went
 * out, so only a mail that was sent is audited (`member.invitation_resent`).
 */
export async function confirmInvitationResent(
  client: CloxaClient,
  input: ConfirmInvitationResentInput,
): Promise<void> {
  const parsed = confirmInvitationResentInput.parse(input);
  const { error } = await client.rpc("rpc_confirm_invitation_resent", {
    p_id: parsed.id,
  });
  if (error) throw new RpcError("rpc_confirm_invitation_resent", error);
}

/**
 * The signed-in invitee: their own linked, unexpired invitations that wait for an
 * answer (organization name and role only).
 */
export async function myPendingInvitations(
  client: CloxaClient,
): Promise<Returns<"rpc_my_pending_invitations">> {
  return unwrap(
    "rpc_my_pending_invitations",
    await client.rpc("rpc_my_pending_invitations"),
  );
}

export const invitationAnswerInput = z.strictObject({ invitationId: uuid });
export type InvitationAnswerInput = z.input<typeof invitationAnswerInput>;

/** The invitee accepts one of their own open invitations. Returns the membership id. */
export async function acceptInvitation(
  client: CloxaClient,
  input: InvitationAnswerInput,
): Promise<string> {
  const parsed = invitationAnswerInput.parse(input);
  return unwrap(
    "rpc_accept_invitation",
    await client.rpc("rpc_accept_invitation", { p_invitation_id: parsed.invitationId }),
  );
}

/** The invitee declines one of their own linked invitations (closed and audited). */
export async function declineInvitation(
  client: CloxaClient,
  input: InvitationAnswerInput,
): Promise<void> {
  const parsed = invitationAnswerInput.parse(input);
  const { error } = await client.rpc("rpc_decline_invitation", {
    p_invitation_id: parsed.invitationId,
  });
  if (error) throw new RpcError("rpc_decline_invitation", error);
}

export const adminMfaResetInfoInput = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
});
export type AdminMfaResetInfoInput = z.input<typeof adminMfaResetInfoInput>;

/**
 * service_role only (operator CLI): the login behind an e-mail, its number of
 * MFA factors and the roles of its memberships. Null when there is no such login.
 */
export async function adminMfaResetInfo(
  client: CloxaClient,
  input: AdminMfaResetInfoInput,
): Promise<Row<"rpc_admin_mfa_reset_info"> | null> {
  const parsed = adminMfaResetInfoInput.parse(input);
  const { data, error } = await client.rpc("rpc_admin_mfa_reset_info", {
    p_email: parsed.email,
  });
  if (error) throw new RpcError("rpc_admin_mfa_reset_info", error);
  return data[0] ?? null;
}

export const adminResetMfaInput = z.strictObject({ userId: uuid });
export type AdminResetMfaInput = z.input<typeof adminResetMfaInput>;

/**
 * service_role only (operator CLI): in one transaction removes every MFA factor
 * and ends every session of the login, with one audit row per organization.
 */
export async function adminResetMfa(
  client: CloxaClient,
  input: AdminResetMfaInput,
): Promise<Row<"rpc_admin_reset_mfa">> {
  const parsed = adminResetMfaInput.parse(input);
  return first(
    "rpc_admin_reset_mfa",
    unwrap(
      "rpc_admin_reset_mfa",
      await client.rpc("rpc_admin_reset_mfa", { p_user_id: parsed.userId }),
    ),
  );
}

export const signOutEverywhereInput = z.strictObject({ employeeId: uuid });
export type SignOutEverywhereInput = z.input<typeof signOutEverywhereInput>;

/**
 * Privileged, fresh MFA. Deletes every session of the employee's login (all
 * orgs). Access tokens already issued stay valid until they expire.
 * Returns the number of sessions revoked.
 */
export async function signOutEverywhere(
  client: CloxaClient,
  input: SignOutEverywhereInput,
): Promise<number> {
  const parsed = signOutEverywhereInput.parse(input);
  return unwrap(
    "rpc_sign_out_everywhere",
    await client.rpc("rpc_sign_out_everywhere", { p_employee_id: parsed.employeeId }),
  );
}

// Offboarding, retention and data-subject access (ADR 007) --------------------------------

export const offboardEmployeeInput = z.strictObject({
  employeeId: uuid,
  /** The last day in service (Europe/Brussels). Defaults to today in the database. */
  leftAt: localDate.optional(),
});
export type OffboardEmployeeInput = z.input<typeof offboardEmployeeInput>;

/**
 * Privileged, fresh MFA: "Uit dienst". Sets the last day, suspends the
 * membership, signs the login out everywhere and deactivates the employee.
 * Returns the stored last day.
 */
export async function offboardEmployee(
  client: CloxaClient,
  input: OffboardEmployeeInput,
): Promise<string> {
  const parsed = offboardEmployeeInput.parse(input);
  return unwrap(
    "rpc_offboard_employee",
    await client.rpc("rpc_offboard_employee", {
      p_employee_id: parsed.employeeId,
      ...optional("p_left_at", parsed.leftAt),
    }),
  );
}

export const reinstateEmployeeInput = z.strictObject({ employeeId: uuid });
export type ReinstateEmployeeInput = z.input<typeof reinstateEmployeeInput>;

/** Privileged, fresh MFA: "Terug in dienst". Refused once the person is anonymised. */
export async function reinstateEmployee(
  client: CloxaClient,
  input: ReinstateEmployeeInput,
): Promise<void> {
  const parsed = reinstateEmployeeInput.parse(input);
  const { error } = await client.rpc("rpc_reinstate_employee", {
    p_employee_id: parsed.employeeId,
  });
  if (error) throw new RpcError("rpc_reinstate_employee", error);
}

export const subjectExportInput = z.strictObject({ employeeId: uuid });
export type SubjectExportInput = z.input<typeof subjectExportInput>;

/** Owner/admin, fresh MFA: everything about one person in the org (AVG art. 15). Audited. */
export async function subjectExport(
  client: CloxaClient,
  input: SubjectExportInput,
): Promise<Json> {
  const parsed = subjectExportInput.parse(input);
  return unwrap(
    "rpc_subject_export",
    await client.rpc("rpc_subject_export", { p_employee_id: parsed.employeeId }),
  );
}

/** Self: the caller's own data in every organization where they are active. Audited. */
export async function myDataExport(client: CloxaClient): Promise<Json> {
  return unwrap("rpc_my_data_export", await client.rpc("rpc_my_data_export"));
}

/**
 * Self: whether the caller left an organization whose records they can still
 * download with `myDataExport` (suspended, last day set, not anonymised).
 */
export async function hasLeaverRecords(client: CloxaClient): Promise<boolean> {
  return unwrap("rpc_has_leaver_records", await client.rpc("rpc_has_leaver_records"));
}

/**
 * Whether the scheduled jobs ran well lately (publishable key, no login). One yes or
 * no: which job it is, is in `cron.job_run_details` (docs/deploy.md section 9).
 */
export async function health(client: CloxaClient): Promise<boolean> {
  return unwrap("rpc_health", await client.rpc("rpc_health"));
}

export const amPrivilegedInput = z.strictObject({ organizationId: uuid });
export type AmPrivilegedInput = z.input<typeof amPrivilegedInput>;

/**
 * Whether the caller is still privileged in the organization: fresh MFA, a live
 * session and an active owner/admin/manager membership. False is an answer, not an
 * error (for example after sign-out everywhere).
 */
export async function amPrivileged(
  client: CloxaClient,
  input: AmPrivilegedInput,
): Promise<boolean> {
  const parsed = amPrivilegedInput.parse(input);
  return unwrap(
    "rpc_am_privileged",
    await client.rpc("rpc_am_privileged", { p_organization_id: parsed.organizationId }),
  );
}

/**
 * Days after closing during which an owner or admin can still read and export
 * (ADR 018). Mirrored from `private.closed_grace_ends_at`.
 */
export const CLOSED_ORGANIZATION_GRACE_DAYS = 30;

/** When the grace period after `closedAt` (ISO instant) ends, counted like the database does. */
export function closedGraceEndsAt(closedAt: string): Date {
  return new Date(
    new Date(closedAt).getTime() + CLOSED_ORGANIZATION_GRACE_DAYS * 24 * 60 * 60 * 1000,
  );
}

/**
 * Self: organizations that closed and suspended the caller (name and dates only),
 * newest first. Empty when there are none.
 */
export async function myClosedOrganizations(
  client: CloxaClient,
): Promise<Returns<"rpc_my_closed_organizations">> {
  return unwrap(
    "rpc_my_closed_organizations",
    await client.rpc("rpc_my_closed_organizations"),
  );
}

const boundedInt = (bounds: { min: number; max: number }) =>
  z.number().int().min(bounds.min).max(bounds.max);

export const updateOrgSettingsInput = z.strictObject({
  organizationId: uuid,
  retentionYears: boundedInt(ORG_SETTING_BOUNDS.retentionYears),
  offlineClocking: z.boolean(),
  offlineMaxSkewMinutes: boundedInt(ORG_SETTING_BOUNDS.offlineMaxSkewMinutes),
  correctionMaxAgeDays: boundedInt(ORG_SETTING_BOUNDS.correctionMaxAgeDays),
});
export type UpdateOrgSettingsInput = z.input<typeof updateOrgSettingsInput>;

/** Owner/admin, fresh MFA. Audited with the new values. */
export async function updateOrgSettings(
  client: CloxaClient,
  input: UpdateOrgSettingsInput,
): Promise<void> {
  const parsed = updateOrgSettingsInput.parse(input);
  const { error } = await client.rpc("rpc_update_org_settings", {
    p_org: parsed.organizationId,
    p_retention_years: parsed.retentionYears,
    p_offline_clocking: parsed.offlineClocking,
    p_offline_max_skew_minutes: parsed.offlineMaxSkewMinutes,
    p_correction_max_age_days: parsed.correctionMaxAgeDays,
  });
  if (error) throw new RpcError("rpc_update_org_settings", error);
}

// Modules (ADR 008) ------------------------------------------------------------------------

export const MODULE_ID_VALUES = [
  "student",
  "flexi",
  "interim",
  "overuren",
  "telework",
] as const;
const moduleId = z.enum(MODULE_ID_VALUES);
/** Mirrors `private.is_module_payload`: a JSON object of at most 8 KiB. */
export const MAX_MODULE_PAYLOAD_BYTES = 8192;
const modulePayload = z
  .record(z.string(), z.unknown())
  .refine(
    (value) =>
      new TextEncoder().encode(JSON.stringify(value)).length <=
      MAX_MODULE_PAYLOAD_BYTES,
    { message: "at most 8 KiB" },
  );
/** Mirrors the database: U+0000-U+001F and U+007F are refused in names. */
function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** An agency name as the export stores it: trimmed, 1 to 200 characters, no control characters. */
const interimAgencyName = z
  .string()
  .max(200)
  .refine(
    (value) =>
      value.length > 0 && value.trim() === value && !hasControlCharacter(value),
    { message: "trimmed, not empty, no control characters" },
  );

export const setOrgModuleInput = z.strictObject({
  organizationId: uuid,
  module: moduleId,
  enabled: z.boolean(),
  config: modulePayload,
});
export type SetOrgModuleInput = z.input<typeof setOrgModuleInput>;

/** Owner/admin, fresh MFA. Audited with the config keys only. */
export async function setOrgModule(
  client: CloxaClient,
  input: SetOrgModuleInput,
): Promise<void> {
  const parsed = setOrgModuleInput.parse(input);
  const { error } = await client.rpc("rpc_set_org_module", {
    p_org: parsed.organizationId,
    p_module: parsed.module,
    p_enabled: parsed.enabled,
    p_config: parsed.config as Json,
  });
  if (error) throw new RpcError("rpc_set_org_module", error);
}

export const setEmployeeModuleDataInput = z.strictObject({
  employeeId: uuid,
  module: moduleId,
  data: modulePayload,
});
export type SetEmployeeModuleDataInput = z.input<typeof setEmployeeModuleDataInput>;

/**
 * Privileged, fresh MFA, a visible employee, the module enabled. The shape
 * of `data` is the module's own (`@cloxa/modules`); the database only bounds it.
 */
export async function setEmployeeModuleData(
  client: CloxaClient,
  input: SetEmployeeModuleDataInput,
): Promise<void> {
  const parsed = setEmployeeModuleDataInput.parse(input);
  const { error } = await client.rpc("rpc_set_employee_module_data", {
    p_employee_id: parsed.employeeId,
    p_module: parsed.module,
    p_data: parsed.data as Json,
  });
  if (error) throw new RpcError("rpc_set_employee_module_data", error);
}

// Exports ----------------------------------------------------------------------------------

/** Inclusive Europe/Brussels days per export, and the stored snapshot size cap. */
export const MAX_EXPORT_PERIOD_DAYS = 62;
export const MAX_EXPORT_CONTENT_BYTES = 10 * 1024 * 1024;

const exportPeriod = <T extends { periodFrom: string; periodTo: string }>(value: T) => {
  const days =
    (Date.parse(`${value.periodTo}T00:00:00Z`) -
      Date.parse(`${value.periodFrom}T00:00:00Z`)) /
    DAY_MS;
  return days >= 0 && days < MAX_EXPORT_PERIOD_DAYS;
};
const exportPeriodMessage = {
  message: `period must be 1 to ${MAX_EXPORT_PERIOD_DAYS} days`,
  path: ["periodTo"],
};

export const createExportInput = z
  .strictObject({
    organizationId: uuid,
    periodFrom: localDate,
    periodTo: localDate,
    /** Null: the whole organization (owner/admin). Sorted and distinct, like the content. */
    siteIds: z
      .array(uuid)
      .min(1)
      .max(500)
      .refine(
        (ids) => ids.every((id, index) => index === 0 || (ids[index - 1] ?? "") < id),
        { message: "sites must be sorted and distinct" },
      )
      .nullable(),
    rowCount: z.int().min(0),
    /** The canonical JSON snapshot, byte for byte what was signed. */
    content: z
      .string()
      .min(2)
      .refine(
        (value) => new TextEncoder().encode(value).length <= MAX_EXPORT_CONTENT_BYTES,
        { message: "content is too large" },
      ),
    signatureHex: z.string().regex(/^[0-9a-f]{128}$/),
    signingKeyId: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/),
    /** Only this interim agency's workers (ADR 008); the content says so too. */
    interimAgency: interimAgencyName.optional(),
  })
  .refine(exportPeriod, exportPeriodMessage);
export type CreateExportInput = z.input<typeof createExportInput>;

/**
 * Privileged, fresh MFA, within the caller's site scope. Stores a snapshot
 * the web server built and signed. Returns the export id.
 */
export async function createExport(
  client: CloxaClient,
  input: CreateExportInput,
): Promise<string> {
  const parsed = createExportInput.parse(input);
  const args = {
    p_org: parsed.organizationId,
    p_period_from: parsed.periodFrom,
    p_period_to: parsed.periodTo,
    p_site_ids: parsed.siteIds,
    p_row_count: parsed.rowCount,
    p_content: parsed.content,
    p_signature: bytea(parsed.signatureHex),
    p_signing_key_id: parsed.signingKeyId,
    ...optional("p_interim_agency", parsed.interimAgency),
  };
  return unwrap(
    "rpc_create_export",
    // The generated types don't model a SQL null site list.
    await client.rpc(
      "rpc_create_export",
      args as Functions["rpc_create_export"]["Args"],
    ),
  );
}

/** Most corrections one export may list (the RPC refuses more: `too_many_corrections`). */
export const MAX_EXPORT_CORRECTIONS = 5000;

export const exportCorrectionsInput = z
  .strictObject({
    organizationId: uuid,
    /** Instants, not days: the caller owns the Brussels calendar. */
    windowStart: instant,
    windowEnd: instant,
    /** Null: every site (owner/admin). Otherwise the export's own site list. */
    siteIds: z.array(uuid).min(1).max(500).nullable(),
    max: z.int().min(1).max(MAX_EXPORT_CORRECTIONS).optional(),
    /**
     * Only requests decided by this instant, whose events were all recorded by
     * it: the instant the caller cuts its clock_events reads at.
     */
    cutoff: instant.optional(),
  })
  .refine((value) => Date.parse(value.windowEnd) > Date.parse(value.windowStart), {
    message: "window must end after it starts",
    path: ["windowEnd"],
  });
export type ExportCorrectionsInput = z.input<typeof exportCorrectionsInput>;

/**
 * Privileged, fresh MFA, in the export's site scope. The approved and
 * rejected correction requests that touch the window, of employees the
 * caller can see, as raw JSON (the web app parses and shapes it; the database
 * has already left out reason and note of anonymised employees).
 */
export async function exportCorrections(
  client: CloxaClient,
  input: ExportCorrectionsInput,
): Promise<Json> {
  const parsed = exportCorrectionsInput.parse(input);
  const args = {
    p_org: parsed.organizationId,
    p_window_start: parsed.windowStart,
    p_window_end: parsed.windowEnd,
    p_site_ids: parsed.siteIds,
    ...optional("p_max", parsed.max),
    ...optional("p_cutoff", parsed.cutoff),
  };
  return unwrap(
    "rpc_export_corrections",
    // The generated types don't model a SQL null site list.
    await client.rpc(
      "rpc_export_corrections",
      args as Functions["rpc_export_corrections"]["Args"],
    ),
  );
}

export const recordExportDownloadInput = z.strictObject({
  /** The organization selected in the app; the export must belong to it. */
  organizationId: uuid,
  exportId: uuid,
  /** `corrections_csv` and `manifest` exist for v2 exports only. */
  format: z.enum(["csv", "json", "corrections_csv", "manifest"]),
});
export type RecordExportDownloadInput = z.input<typeof recordExportDownloadInput>;

/**
 * Privileged, fresh MFA, in scope, and the export belongs to `organizationId`.
 * Writes the `export.downloaded` audit row,
 * then returns the stored export. The only way to read export content: call
 * it before every download.
 */
export async function recordExportDownload(
  client: CloxaClient,
  input: RecordExportDownloadInput,
): Promise<Row<"rpc_record_export_download">> {
  const parsed = recordExportDownloadInput.parse(input);
  const rows = unwrap(
    "rpc_record_export_download",
    await client.rpc("rpc_record_export_download", {
      p_org: parsed.organizationId,
      p_export_id: parsed.exportId,
      p_format: parsed.format,
    }),
  );
  return first("rpc_record_export_download", rows);
}

export const recordExportIntegrityFailureInput = z.strictObject({
  organizationId: uuid,
  exportId: uuid,
  reason: z.enum(["hash", "signature"]),
});
export type RecordExportIntegrityFailureInput = z.input<
  typeof recordExportIntegrityFailureInput
>;

/** Same access as a download. Audits a stored export that failed its hash or signature check. */
export async function recordExportIntegrityFailure(
  client: CloxaClient,
  input: RecordExportIntegrityFailureInput,
): Promise<void> {
  const parsed = recordExportIntegrityFailureInput.parse(input);
  const { error } = await client.rpc("rpc_record_export_integrity_failure", {
    p_org: parsed.organizationId,
    p_export_id: parsed.exportId,
    p_reason: parsed.reason,
  });
  if (error) throw new RpcError("rpc_record_export_integrity_failure", error);
}

export const recordScheduleExportInput = z.strictObject({
  organizationId: uuid,
  periodFrom: localDate,
  periodTo: localDate,
  siteId: uuid.nullable(),
  employeeId: uuid.nullable(),
  statute: statute.nullable(),
});
export type RecordScheduleExportInput = z.input<typeof recordScheduleExportInput>;

/**
 * Privileged with fresh MFA. Audits a download of the team's schedule: call it before
 * the file is handed over. At most 20 an hour per person (`export_rate_limited`).
 */
export async function recordScheduleExport(
  client: CloxaClient,
  input: RecordScheduleExportInput,
): Promise<void> {
  const parsed = recordScheduleExportInput.parse(input);
  const { error } = await client.rpc("rpc_record_schedule_export", {
    p_org: parsed.organizationId,
    p_period_from: parsed.periodFrom,
    p_period_to: parsed.periodTo,
    ...(parsed.siteId === null ? {} : { p_site_id: parsed.siteId }),
    ...(parsed.employeeId === null ? {} : { p_employee_id: parsed.employeeId }),
    ...(parsed.statute === null ? {} : { p_statute: parsed.statute }),
  });
  if (error) throw new RpcError("rpc_record_schedule_export", error);
}

export const recordSelfExportInput = z
  .strictObject({ employeeId: uuid, periodFrom: localDate, periodTo: localDate })
  .refine(exportPeriod, exportPeriodMessage);
export type RecordSelfExportInput = z.input<typeof recordSelfExportInput>;

/** The employee's own row only. Audits a download of their own hours. */
export async function recordSelfExport(
  client: CloxaClient,
  input: RecordSelfExportInput,
): Promise<void> {
  const parsed = recordSelfExportInput.parse(input);
  const { error } = await client.rpc("rpc_record_self_export", {
    p_employee_id: parsed.employeeId,
    p_period_from: parsed.periodFrom,
    p_period_to: parsed.periodTo,
  });
  if (error) throw new RpcError("rpc_record_self_export", error);
}

// Kiosk (ADR 005) --------------------------------------------------------------------------

/** 32 random bytes as lowercase hex: the kiosk's device secret. */
const deviceSecret = z.string().regex(/^[0-9a-f]{64}$/);
/** Format only; the database also refuses trivial PINs (`pin_too_simple`). */
const pinDigits = z.string().regex(/^[0-9]{4,6}$/);

/** Pairing codes: 8 of these 32 symbols (no I, O, 0 or 1). */
export const PAIRING_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const PAIRING_CODE_LENGTH = 8;
const pairingCode = z.string().regex(/^[A-HJ-NP-Z2-9]{8}$/);

export const kioskCreateInput = z.strictObject({
  siteId: uuid,
  name: shortText(100),
});
export type KioskCreateInput = z.input<typeof kioskCreateInput>;

export interface KioskPairingCode {
  pairingCode: string;
  expiresAt: string;
}

/** Owner or admin, fresh MFA. Returns the new kiosk and its one-time pairing code. */
export async function kioskCreate(
  client: CloxaClient,
  input: KioskCreateInput,
): Promise<KioskPairingCode & { deviceId: string }> {
  const parsed = kioskCreateInput.parse(input);
  const row = first(
    "rpc_kiosk_create",
    unwrap(
      "rpc_kiosk_create",
      await client.rpc("rpc_kiosk_create", {
        p_site_id: parsed.siteId,
        p_name: parsed.name,
      }),
    ),
  );
  return {
    deviceId: row.device_id,
    pairingCode: row.pairing_code,
    expiresAt: row.expires_at,
  };
}

export const kioskDeviceInput = z.strictObject({ deviceId: uuid });
export type KioskDeviceInput = z.input<typeof kioskDeviceInput>;

/** Owner or admin, fresh MFA. Replaces any outstanding code of the kiosk. */
export async function kioskNewPairingCode(
  client: CloxaClient,
  input: KioskDeviceInput,
): Promise<KioskPairingCode> {
  const parsed = kioskDeviceInput.parse(input);
  const row = first(
    "rpc_kiosk_new_pairing_code",
    unwrap(
      "rpc_kiosk_new_pairing_code",
      await client.rpc("rpc_kiosk_new_pairing_code", { p_device_id: parsed.deviceId }),
    ),
  );
  return { pairingCode: row.pairing_code, expiresAt: row.expires_at };
}

/** Owner or admin, fresh MFA. The tablet stops working at once. */
export async function kioskRevoke(
  client: CloxaClient,
  input: KioskDeviceInput,
): Promise<void> {
  const parsed = kioskDeviceInput.parse(input);
  const { error } = await client.rpc("rpc_kiosk_revoke", {
    p_device_id: parsed.deviceId,
  });
  if (error) throw new RpcError("rpc_kiosk_revoke", error);
}

/**
 * Owner or admin, fresh MFA, audited. Lifts a pause after too many wrong PINs
 * and clears the kiosk's recent failures, so the tablet works at once.
 */
export async function kioskUnpause(
  client: CloxaClient,
  input: KioskDeviceInput,
): Promise<void> {
  const parsed = kioskDeviceInput.parse(input);
  const { error } = await client.rpc("rpc_kiosk_unpause", {
    p_device_id: parsed.deviceId,
  });
  if (error) throw new RpcError("rpc_kiosk_unpause", error);
}

export const setEmployeePinInput = z.strictObject({ employeeId: uuid, pin: pinDigits });
export type SetEmployeePinInput = z.input<typeof setEmployeePinInput>;

/** Privileged, fresh MFA, manager-scoped (managers: role `employee` or no login). */
export async function setEmployeePin(
  client: CloxaClient,
  input: SetEmployeePinInput,
): Promise<void> {
  const parsed = setEmployeePinInput.parse(input);
  const { error } = await client.rpc("rpc_set_employee_pin", {
    p_employee_id: parsed.employeeId,
    p_pin: parsed.pin,
  });
  if (error) throw new RpcError("rpc_set_employee_pin", error);
}

export const setMyPinInput = z.strictObject({ pin: pinDigits });
export type SetMyPinInput = z.input<typeof setMyPinInput>;

/** The caller's own PIN, in every organization they work for. No MFA needed. */
export async function setMyPin(
  client: CloxaClient,
  input: SetMyPinInput,
): Promise<number> {
  const parsed = setMyPinInput.parse(input);
  return unwrap(
    "rpc_set_my_pin",
    await client.rpc("rpc_set_my_pin", { p_pin: parsed.pin }),
  );
}

// Kiosk device calls: the anon client, no session. Refusals come back as rows,
// so the database keeps the failure record; only a broken call throws.

export const kioskPairInput = z.strictObject({ code: pairingCode });
export type KioskPairInput = z.input<typeof kioskPairInput>;

export type KioskPairResult =
  { ok: true; deviceSecret: string; deviceName: string } | { ok: false; error: string };

/** Unknown, used and expired codes all answer `code_invalid`; `pairing_paused` after 5000 failures. */
export async function kioskPair(
  client: CloxaClient,
  input: KioskPairInput,
): Promise<KioskPairResult> {
  const parsed = kioskPairInput.parse(input);
  const row = first(
    "rpc_kiosk_pair",
    unwrap(
      "rpc_kiosk_pair",
      await client.rpc("rpc_kiosk_pair", { p_code: parsed.code }),
    ),
  );
  // The generated types don't model SQL nulls in returned rows.
  const secret = row.device_secret as string | null;
  const error = row.error_code as string | null;
  if (!row.ok || secret === null) return { ok: false, error: error ?? "code_invalid" };
  return { ok: true, deviceSecret: secret, deviceName: row.device_name };
}

/** What a tablet's start screen shows (ADR 019), least to most. */
export const KIOSK_ROSTER_VIEWS = ["names", "status", "times"] as const;
export type KioskRosterView = (typeof KIOSK_ROSTER_VIEWS)[number];

export const kioskSetDisplayInput = z.strictObject({
  deviceId: uuid,
  rosterView: z.enum(KIOSK_ROSTER_VIEWS),
  showOwnHours: z.boolean(),
});
export type KioskSetDisplayInput = z.input<typeof kioskSetDisplayInput>;

/** Owner or admin, fresh MFA. What this one tablet shows; audited. */
export async function kioskSetDisplay(
  client: CloxaClient,
  input: KioskSetDisplayInput,
): Promise<void> {
  const parsed = kioskSetDisplayInput.parse(input);
  const { error } = await client.rpc("rpc_kiosk_set_display", {
    p_device_id: parsed.deviceId,
    p_roster_view: parsed.rosterView,
    p_show_own_hours: parsed.showOwnHours,
  });
  if (error) throw new RpcError("rpc_kiosk_set_display", error);
}

const kioskEvent = z.object({
  type: z.enum(["clock_in", "clock_out", "break_start", "break_end"]),
  at: z.string(),
  /** Only after the PIN; the start screen does not say it. */
  corrected: z.boolean().optional(),
});
/** An effective clock event as a kiosk gets it: no ids, no place. */
export type KioskEventRow = z.output<typeof kioskEvent>;

const kioskBoardOutput = z.object({
  organization_name: z.string(),
  site_name: z.string(),
  roster_view: z.enum(KIOSK_ROSTER_VIEWS),
  people: z.array(
    z.object({
      employee_id: z.string(),
      display_name: z.string(),
      initials: z.string(),
      has_pin: z.boolean(),
      state: z.enum(["off", "working", "on_break"]).nullable(),
      events: z.array(kioskEvent).nullable(),
    }),
  ),
});

export interface KioskBoardPerson extends KioskRosterEntry {
  /** Null when this tablet shows names only. */
  state: KioskShiftState | null;
  /** Today's events (and those of a shift still open); null unless it shows times. */
  events: readonly KioskEventRow[] | null;
}

export interface KioskBoard {
  organizationName: string;
  siteName: string;
  rosterView: KioskRosterView;
  people: readonly KioskBoardPerson[];
}

/**
 * The start screen of a tablet. Throws like {@link kioskRoster}. The database leaves out
 * what the tablet's setting does not allow.
 */
export async function kioskBoard(
  client: CloxaClient,
  input: KioskRosterInput,
): Promise<KioskBoard> {
  const parsed = kioskRosterInput.parse(input);
  const board = kioskBoardOutput.parse(
    unwrap(
      "rpc_kiosk_board",
      await client.rpc("rpc_kiosk_board", { p_device_secret: parsed.deviceSecret }),
    ),
  );
  return {
    organizationName: board.organization_name,
    siteName: board.site_name,
    rosterView: board.roster_view,
    people: board.people.map((person) => ({
      employeeId: person.employee_id,
      displayName: person.display_name,
      initials: person.initials,
      hasPin: person.has_pin,
      state: person.state,
      events: person.events,
    })),
  };
}

export const kioskRosterInput = z.strictObject({ deviceSecret });
export type KioskRosterInput = z.input<typeof kioskRosterInput>;

export interface KioskRosterEntry {
  employeeId: string;
  displayName: string;
  initials: string;
  hasPin: boolean;
}

/** Throws `device_unknown` (unpaired or revoked) or `device_paused`. Updates last seen. */
export async function kioskRoster(
  client: CloxaClient,
  input: KioskRosterInput,
): Promise<KioskRosterEntry[]> {
  const parsed = kioskRosterInput.parse(input);
  const rows = unwrap(
    "rpc_kiosk_roster",
    await client.rpc("rpc_kiosk_roster", { p_device_secret: parsed.deviceSecret }),
  );
  return rows.map((row) => ({
    employeeId: row.employee_id,
    displayName: row.display_name,
    initials: row.initials,
    hasPin: row.has_pin,
  }));
}

export type KioskShiftState = "off" | "working" | "on_break";

export type KioskResult =
  | { ok: true; state: KioskShiftState; occurredAt: string | null }
  | {
      ok: false;
      /** device_unknown, device_paused, pin_invalid, pin_locked, invalid_transition or invalid_input. */
      error: string;
      triesLeft: number | null;
      retryAfterSeconds: number | null;
    };

/** A kiosk status/clock row, with the SQL nulls the generated types leave out. */
interface KioskRow {
  ok: boolean;
  error_code: string | null;
  tries_left: number | null;
  retry_after: number | null;
  state: string | null;
  occurred_at: string | null;
}

function kioskResult(rpc: string, rows: readonly KioskRow[]): KioskResult {
  const row = first(rpc, rows);
  if (
    row.ok &&
    (row.state === "off" || row.state === "working" || row.state === "on_break")
  ) {
    return { ok: true, state: row.state, occurredAt: row.occurred_at };
  }
  return {
    ok: false,
    error: row.error_code ?? "invalid_input",
    triesLeft: row.tries_left,
    retryAfterSeconds: row.retry_after,
  };
}

export const kioskStatusInput = z.strictObject({
  deviceSecret,
  employeeId: uuid,
  pin: pinDigits,
});
export type KioskStatusInput = z.input<typeof kioskStatusInput>;

/** Needs the PIN; a wrong one counts towards the lockout. Never returns hours. */
export async function kioskStatus(
  client: CloxaClient,
  input: KioskStatusInput,
): Promise<KioskResult> {
  const parsed = kioskStatusInput.parse(input);
  const rows = unwrap(
    "rpc_kiosk_status",
    await client.rpc("rpc_kiosk_status", {
      p_device_secret: parsed.deviceSecret,
      p_employee_id: parsed.employeeId,
      p_pin: parsed.pin,
    }),
  );
  return kioskResult("rpc_kiosk_status", rows);
}

const kioskRecord = z.object({ week_start: z.string(), events: z.array(kioskEvent) });

/** The person's own events of this week (at least seven days, plus an open shift). */
export interface KioskOwnRecord {
  weekStart: string;
  events: readonly KioskEventRow[];
}

/** Like {@link kioskStatus}, with the own record when this tablet shows it (else null). */
export async function kioskVisit(
  client: CloxaClient,
  input: KioskStatusInput,
): Promise<{ result: KioskResult; record: KioskOwnRecord | null }> {
  const parsed = kioskStatusInput.parse(input);
  const rows = unwrap(
    "rpc_kiosk_visit",
    await client.rpc("rpc_kiosk_visit", {
      p_device_secret: parsed.deviceSecret,
      p_employee_id: parsed.employeeId,
      p_pin: parsed.pin,
    }),
  );
  const result = kioskResult("rpc_kiosk_visit", rows);
  const raw = result.ok ? (first("rpc_kiosk_visit", rows).record as Json | null) : null;
  if (raw === null) return { result, record: null };
  const record = kioskRecord.parse(raw);
  return {
    result,
    record: { weekStart: record.week_start, events: record.events },
  };
}

export const kioskClockInput = z
  .strictObject({
    deviceSecret,
    employeeId: uuid,
    pin: pinDigits,
    type: liveClockType,
    idempotencyKey: uuid,
    /** A kiosk stands at a site; with telework on, the database records it anyway. */
    workLocation: z.literal("site").optional(),
  })
  .refine(onlyWithClockIn, onlyWithClockInMessage);
export type KioskClockInput = z.input<typeof kioskClockInput>;

/** Records the event at the kiosk's site. Idempotent per key; `state` is the new state. */
export async function kioskClock(
  client: CloxaClient,
  input: KioskClockInput,
): Promise<KioskResult> {
  const parsed = kioskClockInput.parse(input);
  const rows = unwrap(
    "rpc_kiosk_clock",
    await client.rpc("rpc_kiosk_clock", {
      p_device_secret: parsed.deviceSecret,
      p_employee_id: parsed.employeeId,
      p_pin: parsed.pin,
      p_type: parsed.type,
      p_idempotency_key: parsed.idempotencyKey,
      ...optional("p_work_location", parsed.workLocation),
    }),
  );
  return kioskResult("rpc_kiosk_clock", rows);
}
