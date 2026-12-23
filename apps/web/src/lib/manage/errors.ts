/**
 * Map manage-area RPC failures to friendly Dutch copy keys. Pure so it's
 * unit-testable without a DOM: no `t()` calls here, callers translate the
 * returned key. Mirrors `lib/clock/errors.ts` for the employee app.
 */
import { RpcError } from "@cloxa/db";
import type { CatalogKey } from "@cloxa/i18n";

/** What a team action tells the UI: done, or a catalog key to show. */
export type ManageActionResult =
  { readonly ok: true } | { readonly ok: false; readonly errorKey: CatalogKey };

export type DecideCorrectionErrorKey =
  | "manageVragen.errorInvalidSequence"
  | "manageVragen.errorSelfDecision"
  | "manageVragen.errorStale"
  | "manageVragen.errorEmployeeInactive"
  | "manageVragen.errorAfterLeft"
  | "manageVragen.errorOpenShift"
  | "manageVragen.errorAlreadyDecided"
  | "manageVragen.errorGeneric";

export function mapDecideCorrectionError(error: unknown): DecideCorrectionErrorKey {
  if (error instanceof RpcError) {
    switch (error.message) {
      case "invalid_sequence":
        return "manageVragen.errorInvalidSequence";
      case "self_decision_not_allowed":
        return "manageVragen.errorSelfDecision";
      case "employee_inactive":
        return "manageVragen.errorEmployeeInactive";
      case "event_after_left_at":
        return "manageVragen.errorAfterLeft";
      case "open_shift":
        return "manageVragen.errorOpenShift";
      // A colleague was faster, or the employee took the question back.
      case "correction_not_pending":
        return "manageVragen.errorAlreadyDecided";
      case "target_not_effective":
      case "stale_target":
        return "manageVragen.errorStale";
      default:
        return "manageVragen.errorGeneric";
    }
  }
  return "manageVragen.errorGeneric";
}

/** Keys the decide actions may put in `?error=`: the mapper's, plus the missing-note one. */
export const DECIDE_ERROR_KEYS = [
  "manageVragen.errorInvalidSequence",
  "manageVragen.errorSelfDecision",
  "manageVragen.errorStale",
  "manageVragen.errorEmployeeInactive",
  "manageVragen.errorAfterLeft",
  "manageVragen.errorOpenShift",
  "manageVragen.errorAlreadyDecided",
  "manageVragen.errorGeneric",
  "manageVragen.rejectNoteRequired",
] as const;

export type DecideErrorKey = (typeof DECIDE_ERROR_KEYS)[number];

/** A query value as a safe copy key, or null: never trust `?error=` as a catalog key. */
export function decideErrorKey(value: unknown): DecideErrorKey | null {
  return typeof value === "string" &&
    (DECIDE_ERROR_KEYS as readonly string[]).includes(value)
    ? (value as DecideErrorKey)
    : null;
}

export type ManagerCorrectErrorKey =
  | "manageCorrection.errorNotAuthorized"
  | "manageCorrection.errorSelf"
  | "manageCorrection.errorSiteNotAssigned"
  | "manageCorrection.errorInvalid"
  | "manageCorrection.errorAnonymised"
  | "manageCorrection.errorInactive"
  | "manageCorrection.errorAfterLeft"
  | "manageCorrection.errorOpenShift"
  | "manageCorrection.errorSiteInactive"
  | "manageCorrection.errorTargetStale"
  | "manageCorrection.errorTooOld"
  | "manageCorrection.errorInFuture"
  | "manageCorrection.errorNotIncreasing"
  | "manageCorrection.errorConflict"
  | "manageCorrection.errorSequenceClockIn"
  | "manageCorrection.errorSequenceClockOut"
  | "manageCorrection.errorSequenceBreakStart"
  | "manageCorrection.errorSequenceBreakEnd"
  | "manageCorrection.errorSequence"
  | "manageCorrection.errorRateLimited"
  | "manageCorrection.errorGeneric";

/** `invalid_sequence` names the impossible step in its detail: `state=off type=clock_out ...`. */
function sequenceKey(details: string | null): ManagerCorrectErrorKey {
  const type = /(?:^|\s)type=(\w+)/.exec(details ?? "")?.[1];
  switch (type) {
    case "clock_in":
      return "manageCorrection.errorSequenceClockIn";
    case "clock_out":
      return "manageCorrection.errorSequenceClockOut";
    case "break_start":
      return "manageCorrection.errorSequenceBreakStart";
    case "break_end":
      return "manageCorrection.errorSequenceBreakEnd";
    default:
      return "manageCorrection.errorSequence";
  }
}

/** Every refusal of `rpc_manager_correct`, as a copy key (no `t()` here). */
export function mapManagerCorrectError(error: unknown): ManagerCorrectErrorKey {
  if (!(error instanceof RpcError)) return "manageCorrection.errorGeneric";
  switch (error.message) {
    case "not_authorized":
      return "manageCorrection.errorNotAuthorized";
    case "self_correction_not_allowed":
      return "manageCorrection.errorSelf";
    case "site_not_assigned":
      return "manageCorrection.errorSiteNotAssigned";
    case "invalid_kind":
    case "invalid_reason":
    case "invalid_proposal":
    case "invalid_proposed_time":
    case "invalid_targets":
      return "manageCorrection.errorInvalid";
    case "employee_anonymised":
      return "manageCorrection.errorAnonymised";
    case "employee_inactive":
      return "manageCorrection.errorInactive";
    case "event_after_left_at":
      return "manageCorrection.errorAfterLeft";
    case "open_shift":
      return "manageCorrection.errorOpenShift";
    case "site_inactive":
      return "manageCorrection.errorSiteInactive";
    case "target_not_effective":
      return "manageCorrection.errorTargetStale";
    case "target_too_old":
    case "proposed_time_too_old":
      return "manageCorrection.errorTooOld";
    case "proposed_time_in_future":
      return "manageCorrection.errorInFuture";
    case "proposed_times_not_increasing":
      return "manageCorrection.errorNotIncreasing";
    case "proposed_time_conflict":
      return "manageCorrection.errorConflict";
    case "invalid_sequence":
      return sequenceKey(error.details);
    case "correction_rate_limited":
      return "manageCorrection.errorRateLimited";
    default:
      return "manageCorrection.errorGeneric";
  }
}

export type DecideReturnTo = "vandaag" | "aanvragen";

/** The fixed place a decision returns to; anything else means Aanvragen. */
export function decideReturnTo(value: unknown): DecideReturnTo {
  return value === "vandaag" ? "vandaag" : "aanvragen";
}

export type SetScheduleErrorKey =
  | "schedule.errorInvalidValidFrom"
  | "schedule.errorInvalidPattern"
  | "schedule.errorNotAuthorized"
  | "schedule.errorGeneric";

export function mapSetScheduleError(error: unknown): SetScheduleErrorKey {
  if (error instanceof RpcError) {
    switch (error.message) {
      case "invalid_valid_from":
        return "schedule.errorInvalidValidFrom";
      case "invalid_schedule_pattern":
        return "schedule.errorInvalidPattern";
      case "not_authorized":
        return "schedule.errorNotAuthorized";
      default:
        return "schedule.errorGeneric";
    }
  }
  return "schedule.errorGeneric";
}

/**
 * The invitation exists, but the e-mail to the person could not be sent or
 * accepted. `mail_rate_limited`: Supabase's hourly mail limit; the invitation
 * then stays open for "Opnieuw versturen". `code` is the error code for the
 * log and HQ, never a message or address.
 */
export class InviteDeliveryError extends Error {
  readonly reason: "mail_rate_limited" | "failed";
  readonly code: string;

  constructor(reason: "mail_rate_limited" | "failed" = "failed", code = "unknown") {
    super("invite_delivery_failed");
    this.name = "InviteDeliveryError";
    this.reason = reason;
    this.code = code;
  }
}

export type InviteErrorKey =
  | "manageTeam.errorEmailInUse"
  | "manageTeam.errorEmailLeft"
  | "manageTeam.errorEmailLeftManager"
  | "manageTeam.errorSiteNotManaged"
  | "manageTeam.errorRoleNotAllowed"
  | "manageTeam.errorEmailDelivery"
  | "manageTeam.errorMailLimit"
  | "manageTeam.errorResendTooSoon"
  | "manageTeam.errorRateLimited"
  | "manageTeam.errorInviteClosed"
  | "manageTeam.errorPersonLeft"
  | "manageEmployee.inviteErrorHasLogin"
  | "manageEmployee.inviteErrorOpen"
  | "manageTeam.errorGeneric";

export function mapInviteError(error: unknown, callerRole?: string): InviteErrorKey {
  if (error instanceof InviteDeliveryError) {
    return error.reason === "mail_rate_limited"
      ? "manageTeam.errorMailLimit"
      : "manageTeam.errorEmailDelivery";
  }
  if (error instanceof RpcError) {
    switch (error.message) {
      // Someone who left is still a member: point to "Terug in dienst".
      // A manager cannot see leavers outside their sites: ask an admin instead.
      case "already_member_suspended":
        return callerRole === "manager"
          ? "manageTeam.errorEmailLeftManager"
          : "manageTeam.errorEmailLeft";
      case "already_invited":
      case "already_member":
      case "email_already_invited":
      case "email_already_member":
        return "manageTeam.errorEmailInUse";
      case "site_not_managed":
        return "manageTeam.errorSiteNotManaged";
      case "role_not_allowed":
        return "manageTeam.errorRoleNotAllowed";
      // "Uitnodigen voor de app" for an existing person.
      case "employee_has_login":
        return "manageEmployee.inviteErrorHasLogin";
      case "employee_already_invited":
        return "manageEmployee.inviteErrorOpen";
      case "employee_left":
      case "employee_inactive":
      case "employee_anonymised":
      case "employee_unavailable":
        return "manageTeam.errorPersonLeft";
      case "resend_too_soon":
        return "manageTeam.errorResendTooSoon";
      case "resend_rate_limited":
      case "invite_rate_limited":
        return "manageTeam.errorRateLimited";
      case "resend_not_pending":
      case "invitation_not_open":
      case "invitation_expired":
      case "invitation_revoked":
        return "manageTeam.errorInviteClosed";
      default:
        return "manageTeam.errorGeneric";
    }
  }
  return "manageTeam.errorGeneric";
}

export type PersonErrorKey =
  | "manageTeam.errorSiteNotManaged"
  | "manageTeam.errorSiteInvalid"
  | "manageTeam.errorSiteRequired"
  | "manageTeam.errorCodeInUse"
  | "manageTeam.errorRateLimited"
  | "manageTeam.errorNotAllowed"
  | "manageTeam.errorPersonLeft"
  | "manageTeam.errorOpenShift"
  | "manageTeam.errorGeneric";

/** Every refusal of `rpc_create_staff` and `rpc_update_employee`, as a copy key. */
export function mapPersonError(error: unknown): PersonErrorKey {
  if (!(error instanceof RpcError)) return "manageTeam.errorGeneric";
  switch (error.message) {
    case "site_not_managed":
      return "manageTeam.errorSiteNotManaged";
    case "invalid_site":
      return "manageTeam.errorSiteInvalid";
    case "site_required":
      return "manageTeam.errorSiteRequired";
    case "employee_code_in_use":
      return "manageTeam.errorCodeInUse";
    case "staff_rate_limited":
    case "update_rate_limited":
      return "manageTeam.errorRateLimited";
    case "not_authorized":
      return "manageTeam.errorNotAllowed";
    case "employee_left":
    case "employee_anonymised":
    case "employee_inactive":
      return "manageTeam.errorPersonLeft";
    case "open_shift_at_site":
      return "manageTeam.errorOpenShift";
    default:
      return "manageTeam.errorGeneric";
  }
}

export type MemberRoleErrorKey =
  | "manageEmployee.errorRoleSelf"
  | "manageEmployee.errorRoleNoSites"
  | "manageEmployee.errorRoleNotActive"
  | "manageEmployee.errorNotManager"
  | "manageTeam.errorRoleNotAllowed"
  | "manageTeam.errorSiteInvalid"
  | "manageTeam.errorSiteRequired"
  | "manageTeam.errorRateLimited"
  | "manageTeam.errorNotAllowed"
  | "manageTeam.errorPersonLeft"
  | "manageTeam.errorGeneric";

/** Every refusal of `rpc_change_member_role` and `rpc_set_manager_sites`, as a copy key. */
export function mapMemberRoleError(error: unknown): MemberRoleErrorKey {
  if (!(error instanceof RpcError)) return "manageTeam.errorGeneric";
  switch (error.message) {
    case "self_change_not_allowed":
      return "manageEmployee.errorRoleSelf";
    case "role_not_allowed":
      return "manageTeam.errorRoleNotAllowed";
    // The only active sites the person works on are none: they need one first.
    case "site_required":
      return "manageEmployee.errorRoleNoSites";
    case "invalid_site":
      return "manageTeam.errorSiteInvalid";
    case "member_not_active":
      return "manageEmployee.errorRoleNotActive";
    case "not_a_manager":
      return "manageEmployee.errorNotManager";
    case "update_rate_limited":
      return "manageTeam.errorRateLimited";
    case "not_authorized":
      return "manageTeam.errorNotAllowed";
    case "employee_left":
    case "employee_anonymised":
      return "manageTeam.errorPersonLeft";
    default:
      return "manageTeam.errorGeneric";
  }
}

export type SiteErrorKey =
  | "manageSites.errorName"
  | "manageSites.errorNameInUse"
  | "manageSites.errorLastActive"
  | "manageSites.errorOpenShifts"
  | "manageSites.errorTooMany"
  | "manageSites.errorNotAllowed"
  | "manageSites.errorGeneric";

/** Every refusal of `rpc_create_site` and `rpc_update_site`, as a copy key. */
export function mapSiteError(error: unknown): SiteErrorKey {
  if (!(error instanceof RpcError)) return "manageSites.errorGeneric";
  switch (error.message) {
    case "invalid_name":
    case "invalid_input":
      return "manageSites.errorName";
    case "site_name_in_use":
      return "manageSites.errorNameInUse";
    case "last_active_site":
      return "manageSites.errorLastActive";
    case "site_has_open_shifts":
      return "manageSites.errorOpenShifts";
    case "too_many_sites":
      return "manageSites.errorTooMany";
    case "not_authorized":
      return "manageSites.errorNotAllowed";
    default:
      return "manageSites.errorGeneric";
  }
}
