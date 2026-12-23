import { describe, expect, it } from "vitest";

import { RpcError } from "@cloxa/db";

import {
  decideErrorKey,
  decideReturnTo,
  InviteDeliveryError,
  mapDecideCorrectionError,
  mapInviteError,
  mapManagerCorrectError,
  mapMemberRoleError,
  mapPersonError,
  mapSetScheduleError,
  mapSiteError,
} from "./errors";

function rpcError(message: string): RpcError {
  return new RpcError("rpc_decide_correction", { message, code: "P0001" });
}

describe("mapDecideCorrectionError", () => {
  it("maps invalid_sequence", () => {
    expect(mapDecideCorrectionError(rpcError("invalid_sequence"))).toBe(
      "manageVragen.errorInvalidSequence",
    );
  });

  it("maps self_decision_not_allowed", () => {
    expect(mapDecideCorrectionError(rpcError("self_decision_not_allowed"))).toBe(
      "manageVragen.errorSelfDecision",
    );
  });

  it("maps a stale target", () => {
    expect(mapDecideCorrectionError(rpcError("target_not_effective"))).toBe(
      "manageVragen.errorStale",
    );
  });

  it("says when a colleague was faster, instead of advising to refuse", () => {
    expect(mapDecideCorrectionError(rpcError("correction_not_pending"))).toBe(
      "manageVragen.errorAlreadyDecided",
    );
  });

  it("falls back to a generic error for anything else, including non-RpcErrors", () => {
    expect(mapDecideCorrectionError(rpcError("something_else"))).toBe(
      "manageVragen.errorGeneric",
    );
    expect(mapDecideCorrectionError(new TypeError("network"))).toBe(
      "manageVragen.errorGeneric",
    );
  });
});

describe("mapDecideCorrectionError, inactive employee", () => {
  it("says the employee left", () => {
    expect(mapDecideCorrectionError(rpcError("employee_inactive"))).toBe(
      "manageVragen.errorEmployeeInactive",
    );
    expect(decideErrorKey("manageVragen.errorEmployeeInactive")).toBe(
      "manageVragen.errorEmployeeInactive",
    );
  });

  it("says only hours up to the last working day can still change", () => {
    expect(mapDecideCorrectionError(rpcError("event_after_left_at"))).toBe(
      "manageVragen.errorAfterLeft",
    );
    expect(decideErrorKey("manageVragen.errorAfterLeft")).toBe(
      "manageVragen.errorAfterLeft",
    );
  });
});

describe("mapDecideCorrectionError, open shift of a leaver", () => {
  it("says the shift would stay open", () => {
    expect(mapDecideCorrectionError(rpcError("open_shift"))).toBe(
      "manageVragen.errorOpenShift",
    );
    expect(decideErrorKey("manageVragen.errorOpenShift")).toBe(
      "manageVragen.errorOpenShift",
    );
  });
});

describe("mapManagerCorrectError", () => {
  const cases: [string, string][] = [
    ["not_authorized", "manageCorrection.errorNotAuthorized"],
    ["self_correction_not_allowed", "manageCorrection.errorSelf"],
    ["site_not_assigned", "manageCorrection.errorSiteNotAssigned"],
    ["invalid_kind", "manageCorrection.errorInvalid"],
    ["invalid_reason", "manageCorrection.errorInvalid"],
    ["invalid_proposal", "manageCorrection.errorInvalid"],
    ["invalid_proposed_time", "manageCorrection.errorInvalid"],
    ["invalid_targets", "manageCorrection.errorInvalid"],
    ["employee_anonymised", "manageCorrection.errorAnonymised"],
    ["employee_inactive", "manageCorrection.errorInactive"],
    ["event_after_left_at", "manageCorrection.errorAfterLeft"],
    ["open_shift", "manageCorrection.errorOpenShift"],
    ["site_inactive", "manageCorrection.errorSiteInactive"],
    ["target_not_effective", "manageCorrection.errorTargetStale"],
    ["target_too_old", "manageCorrection.errorTooOld"],
    ["proposed_time_too_old", "manageCorrection.errorTooOld"],
    ["proposed_time_in_future", "manageCorrection.errorInFuture"],
    ["proposed_times_not_increasing", "manageCorrection.errorNotIncreasing"],
    ["proposed_time_conflict", "manageCorrection.errorConflict"],
    ["invalid_sequence", "manageCorrection.errorSequence"],
    ["correction_rate_limited", "manageCorrection.errorRateLimited"],
    ["something_else", "manageCorrection.errorGeneric"],
  ];

  it.each(cases)("maps %s", (code, key) => {
    expect(mapManagerCorrectError(rpcError(code))).toBe(key);
  });

  it("names the impossible step of an invalid sequence", () => {
    const sequence = (details: string) =>
      mapManagerCorrectError(
        new RpcError("rpc_manager_correct", {
          message: "invalid_sequence",
          code: "P0001",
          details,
        }),
      );
    expect(sequence("state=off type=clock_out occurred_at=2026-10-01")).toBe(
      "manageCorrection.errorSequenceClockOut",
    );
    expect(sequence("state=working type=clock_in occurred_at=x")).toBe(
      "manageCorrection.errorSequenceClockIn",
    );
    expect(sequence("state=off type=break_start occurred_at=x")).toBe(
      "manageCorrection.errorSequenceBreakStart",
    );
    expect(sequence("state=working type=break_end occurred_at=x")).toBe(
      "manageCorrection.errorSequenceBreakEnd",
    );
    expect(sequence("garbage")).toBe("manageCorrection.errorSequence");
  });

  it("falls back to generic for non-RpcErrors", () => {
    expect(mapManagerCorrectError(new TypeError("network"))).toBe(
      "manageCorrection.errorGeneric",
    );
  });
});

describe("mapInviteError", () => {
  it("maps a duplicate email", () => {
    expect(mapInviteError(rpcError("email_already_invited"))).toBe(
      "manageTeam.errorEmailInUse",
    );
  });

  it("maps an unmanaged site", () => {
    expect(mapInviteError(rpcError("site_not_managed"))).toBe(
      "manageTeam.errorSiteNotManaged",
    );
  });

  it("maps the refusals of an invitation for an existing person", () => {
    expect(mapInviteError(rpcError("employee_has_login"))).toBe(
      "manageEmployee.inviteErrorHasLogin",
    );
    expect(mapInviteError(rpcError("employee_already_invited"))).toBe(
      "manageEmployee.inviteErrorOpen",
    );
    for (const code of [
      "employee_left",
      "employee_inactive",
      "employee_anonymised",
      "employee_unavailable",
    ]) {
      expect(mapInviteError(rpcError(code))).toBe("manageTeam.errorPersonLeft");
    }
  });

  it("maps the codes the database really raises", () => {
    expect(mapInviteError(rpcError("already_invited"))).toBe(
      "manageTeam.errorEmailInUse",
    );
    expect(mapInviteError(rpcError("already_member"))).toBe(
      "manageTeam.errorEmailInUse",
    );
    expect(mapInviteError(rpcError("already_member_suspended"))).toBe(
      "manageTeam.errorEmailLeft",
    );
    expect(mapInviteError(rpcError("already_member_suspended"), "manager")).toBe(
      "manageTeam.errorEmailLeftManager",
    );
    expect(mapInviteError(rpcError("already_member_suspended"), "admin")).toBe(
      "manageTeam.errorEmailLeft",
    );
    expect(mapInviteError(rpcError("resend_too_soon"))).toBe(
      "manageTeam.errorResendTooSoon",
    );
    expect(mapInviteError(rpcError("invitation_not_open"))).toBe(
      "manageTeam.errorInviteClosed",
    );
    expect(mapInviteError(rpcError("invite_rate_limited"))).toBe(
      "manageTeam.errorRateLimited",
    );
  });

  it("maps a failed e-mail to the delivery message", () => {
    expect(mapInviteError(new InviteDeliveryError())).toBe(
      "manageTeam.errorEmailDelivery",
    );
  });

  it("maps Supabase's mail limit to its own message", () => {
    expect(
      mapInviteError(
        new InviteDeliveryError("mail_rate_limited", "over_email_send_rate_limit"),
      ),
    ).toBe("manageTeam.errorMailLimit");
  });

  it("falls back to a generic error", () => {
    expect(mapInviteError(rpcError("anything"))).toBe("manageTeam.errorGeneric");
  });
});

describe("mapPersonError", () => {
  it("maps the refusals of adding and editing people", () => {
    expect(mapPersonError(rpcError("employee_code_in_use"))).toBe(
      "manageTeam.errorCodeInUse",
    );
    expect(mapPersonError(rpcError("site_not_managed"))).toBe(
      "manageTeam.errorSiteNotManaged",
    );
    expect(mapPersonError(rpcError("employee_left"))).toBe(
      "manageTeam.errorPersonLeft",
    );
    expect(mapPersonError(rpcError("open_shift_at_site"))).toBe(
      "manageTeam.errorOpenShift",
    );
    expect(mapPersonError(rpcError("staff_rate_limited"))).toBe(
      "manageTeam.errorRateLimited",
    );
    expect(mapPersonError(rpcError("update_rate_limited"))).toBe(
      "manageTeam.errorRateLimited",
    );
  });

  it("falls back to generic for anything else", () => {
    expect(mapPersonError(rpcError("anything"))).toBe("manageTeam.errorGeneric");
    expect(mapPersonError(new TypeError("network"))).toBe("manageTeam.errorGeneric");
  });
});

describe("mapMemberRoleError", () => {
  it("maps the refusals of role and managed-site changes", () => {
    expect(mapMemberRoleError(rpcError("self_change_not_allowed"))).toBe(
      "manageEmployee.errorRoleSelf",
    );
    expect(mapMemberRoleError(rpcError("role_not_allowed"))).toBe(
      "manageTeam.errorRoleNotAllowed",
    );
    expect(mapMemberRoleError(rpcError("site_required"))).toBe(
      "manageEmployee.errorRoleNoSites",
    );
    expect(mapMemberRoleError(rpcError("member_not_active"))).toBe(
      "manageEmployee.errorRoleNotActive",
    );
    expect(mapMemberRoleError(rpcError("not_a_manager"))).toBe(
      "manageEmployee.errorNotManager",
    );
    expect(mapMemberRoleError(rpcError("update_rate_limited"))).toBe(
      "manageTeam.errorRateLimited",
    );
    expect(mapMemberRoleError(rpcError("not_authorized"))).toBe(
      "manageTeam.errorNotAllowed",
    );
  });

  it("falls back to generic for anything else", () => {
    expect(mapMemberRoleError(rpcError("anything"))).toBe("manageTeam.errorGeneric");
    expect(mapMemberRoleError(new TypeError("network"))).toBe(
      "manageTeam.errorGeneric",
    );
  });
});

describe("mapSiteError", () => {
  it("maps the refusals of site changes", () => {
    expect(mapSiteError(rpcError("site_name_in_use"))).toBe(
      "manageSites.errorNameInUse",
    );
    expect(mapSiteError(rpcError("last_active_site"))).toBe(
      "manageSites.errorLastActive",
    );
    expect(mapSiteError(rpcError("site_has_open_shifts"))).toBe(
      "manageSites.errorOpenShifts",
    );
    expect(mapSiteError(rpcError("too_many_sites"))).toBe("manageSites.errorTooMany");
    expect(mapSiteError(rpcError("invalid_name"))).toBe("manageSites.errorName");
  });

  it("falls back to generic for anything else", () => {
    expect(mapSiteError(rpcError("anything"))).toBe("manageSites.errorGeneric");
  });
});

describe("mapSetScheduleError", () => {
  it("maps an out-of-range valid_from", () => {
    expect(mapSetScheduleError(rpcError("invalid_valid_from"))).toBe(
      "schedule.errorInvalidValidFrom",
    );
  });

  it("maps an invalid pattern", () => {
    expect(mapSetScheduleError(rpcError("invalid_schedule_pattern"))).toBe(
      "schedule.errorInvalidPattern",
    );
  });

  it("maps not_authorized", () => {
    expect(mapSetScheduleError(rpcError("not_authorized"))).toBe(
      "schedule.errorNotAuthorized",
    );
  });

  it("falls back to a generic error", () => {
    expect(mapSetScheduleError(rpcError("anything"))).toBe("schedule.errorGeneric");
    expect(mapSetScheduleError(new TypeError("network"))).toBe("schedule.errorGeneric");
  });
});

describe("decideErrorKey", () => {
  it("accepts every key the decide actions can return", () => {
    for (const message of [
      "invalid_sequence",
      "self_decision_not_allowed",
      "correction_not_pending",
      "whatever",
    ]) {
      const key = mapDecideCorrectionError(rpcError(message));
      expect(decideErrorKey(key)).toBe(key);
    }
    expect(decideErrorKey("manageVragen.rejectNoteRequired")).toBe(
      "manageVragen.rejectNoteRequired",
    );
  });

  it("drops anything else, including other catalog keys", () => {
    expect(decideErrorKey("manageVragen.nope")).toBeNull();
    expect(decideErrorKey("manageVragen.heading")).toBeNull();
    expect(decideErrorKey("")).toBeNull();
    expect(decideErrorKey(undefined)).toBeNull();
    expect(decideErrorKey(["manageVragen.errorStale"])).toBeNull();
  });
});

describe("decideReturnTo", () => {
  it("only knows vandaag, else aanvragen", () => {
    expect(decideReturnTo("vandaag")).toBe("vandaag");
    expect(decideReturnTo("aanvragen")).toBe("aanvragen");
    expect(decideReturnTo("https://evil.example")).toBe("aanvragen");
    expect(decideReturnTo(null)).toBe("aanvragen");
  });
});
