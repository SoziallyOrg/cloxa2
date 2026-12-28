/**
 * "Uit dienst": the plain-Dutch consequences shown in the confirm step, the
 * retention the org actually applies, and friendly error keys. Pure, so the
 * copy people agree to is unit-tested.
 */
import { RpcError } from "@cloxa/db";
import type { CatalogKey } from "@cloxa/i18n";

/** The legal floor the database also enforces (ADR 007). */
export const MIN_RETENTION_YEARS = 5;

export interface CopyLine {
  readonly key: CatalogKey;
  readonly values?: Readonly<Record<string, string | number>>;
}

export interface OffboardCopyInput {
  readonly name: string;
  /** The organization the person leaves: the login ends here only. */
  readonly organizationName: string;
  /** Open correction requests of this person; deciding them is impossible after leaving. */
  readonly pendingRequests: number;
  /** False for kiosk-only workers: there is no login to end. */
  readonly hasLogin: boolean;
  /** An invitation nobody accepted yet: offboarding withdraws it. */
  readonly hasOpenInvitation: boolean;
  /** Offboarding deletes the kiosk PIN; say so only when there is one. */
  readonly hasPin: boolean;
  readonly retentionYears: number;
}

/** Retention from `organizations.settings`: never below 5 years, 5 when unset. */
export function effectiveRetentionYears(settings: unknown): number {
  const raw =
    settings !== null && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)["retention_years"]
      : undefined;
  if (typeof raw !== "number" || !Number.isFinite(raw)) return MIN_RETENTION_YEARS;
  return Math.max(MIN_RETENTION_YEARS, Math.floor(raw));
}

export function offboardConfirmLines(input: OffboardCopyInput): CopyLine[] {
  const name = { name: input.name };
  return [
    ...(input.pendingRequests > 0
      ? [
          {
            key: "manageEmployee.offboardPendingRequests" as const,
            values: { count: input.pendingRequests },
          },
        ]
      : []),
    ...(input.hasLogin
      ? [
          {
            key: "manageEmployee.offboardConsequenceLogin" as const,
            values: { name: input.name, organization: input.organizationName },
          },
          { key: "manageEmployee.offboardConsequenceExport" as const, values: name },
        ]
      : []),
    ...(input.hasOpenInvitation
      ? [{ key: "manageEmployee.offboardConsequenceInvitation" as const }]
      : []),
    { key: "manageEmployee.offboardConsequenceClock", values: name },
    ...(input.hasPin
      ? [{ key: "manageEmployee.offboardConsequencePin" as const, values: name }]
      : []),
    { key: "manageEmployee.offboardConsequenceRecords" },
    {
      key: "manageEmployee.offboardConsequenceRetention",
      values: { years: Math.max(MIN_RETENTION_YEARS, input.retentionYears) },
    },
    { key: "manageEmployee.offboardConsequenceUndo" },
  ];
}

export type OffboardErrorKey =
  | "manageEmployee.errorNotAllowed"
  | "manageEmployee.errorOwner"
  | "manageEmployee.errorSelf"
  | "manageEmployee.errorAlreadyLeft"
  | "manageEmployee.errorNotLeft"
  | "manageEmployee.errorAnonymised"
  | "manageEmployee.errorMembershipSuspended"
  | "manageEmployee.errorLeftAtBeforeLastEvent"
  | "manageEmployee.errorLeftAtInvalid"
  | "manageEmployee.errorOpenShift"
  | "manageEmployee.errorGeneric";

export function mapOffboardError(error: unknown): OffboardErrorKey {
  if (!(error instanceof RpcError)) return "manageEmployee.errorGeneric";
  switch (error.message) {
    case "not_authorized":
      return "manageEmployee.errorNotAllowed";
    case "cannot_offboard_owner":
      return "manageEmployee.errorOwner";
    case "cannot_offboard_self":
      return "manageEmployee.errorSelf";
    case "already_left":
      return "manageEmployee.errorAlreadyLeft";
    case "not_left":
      return "manageEmployee.errorNotLeft";
    case "membership_suspended":
      return "manageEmployee.errorMembershipSuspended";
    case "left_at_before_last_event":
      return "manageEmployee.errorLeftAtBeforeLastEvent";
    case "invalid_left_at":
      return "manageEmployee.errorLeftAtInvalid";
    case "open_shift":
      return "manageEmployee.errorOpenShift";
    case "employee_anonymised":
      return "manageEmployee.errorAnonymised";
    default:
      return "manageEmployee.errorGeneric";
  }
}
