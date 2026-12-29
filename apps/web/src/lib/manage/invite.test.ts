import { beforeEach, describe, expect, it, vi } from "vitest";

import { RpcError } from "@cloxa/db";

/**
 * The invitation mail flow with Supabase replaced by fakes: what is called,
 * in which order, and what the caller is told when a step fails.
 */

const state = vi.hoisted(() => ({
  calls: [] as string[],
  createUser: vi.fn(),
  deleteUser: vi.fn(),
  getUserById: vi.fn(),
  updateUserById: vi.fn(),
  signInWithOtp: vi.fn(),
  inviteMember: vi.fn(),
  inviteExistingEmployee: vi.fn(),
  linkInvitedUser: vi.fn(),
  revokeInvitation: vi.fn(),
  resendInvitation: vi.fn(),
  confirmInvitationResent: vi.fn(),
  invitedAuthUserId: vi.fn(),
  opsReports: [] as [string, unknown][],
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/limiter", () => ({ requestClientIp: async () => "203.0.113.7" }));
vi.mock("@/lib/monitoring/report", () => ({
  reportOpsFailure: async (kind: string, code: unknown) => {
    state.opsReports.push([kind, code]);
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  createServiceClient: () => ({
    auth: {
      admin: {
        createUser: state.createUser,
        deleteUser: state.deleteUser,
        getUserById: state.getUserById,
        updateUserById: state.updateUserById,
      },
    },
  }),
  createOtpSender: (ip: string | null) => {
    state.calls.push(`otp-sender:${ip}`);
    return { auth: { signInWithOtp: state.signInWithOtp } };
  },
}));
vi.mock("@cloxa/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@cloxa/db")>()),
  inviteMember: state.inviteMember,
  inviteExistingEmployee: state.inviteExistingEmployee,
  linkInvitedUser: state.linkInvitedUser,
  revokeInvitation: state.revokeInvitation,
  resendInvitation: state.resendInvitation,
  confirmInvitationResent: state.confirmInvitationResent,
  invitedAuthUserId: state.invitedAuthUserId,
}));

const { sendInvite, sendInviteToExisting, resendInviteMail } = await import("./invite");
const { InviteDeliveryError, mapInviteError } = await import("./errors");

const CALLER = {} as never;
const INVITATION = "7f1c6a52-4c1e-4a7e-9a55-3f7f1b2f0a01";
const USER = "7f1c6a52-4c1e-4a7e-9a55-3f7f1b2f0a02";
const INPUT = {
  organizationId: "7f1c6a52-4c1e-4a7e-9a55-3f7f1b2f0a03",
  email: " Jan@Demo.test ",
  role: "employee" as const,
  displayName: "Jan",
  siteIds: [],
};

beforeEach(() => {
  state.calls = [];
  state.opsReports = [];
  vi.spyOn(console, "error")
    .mockImplementation(() => {})
    .mockClear();
  state.createUser.mockReset().mockResolvedValue({
    data: { user: { id: USER } },
    error: null,
  });
  state.deleteUser.mockReset().mockResolvedValue({ error: null });
  state.getUserById.mockReset().mockResolvedValue({
    data: { user: { id: USER, email_confirmed_at: "2026-10-01T08:00:00Z" } },
    error: null,
  });
  state.updateUserById.mockReset().mockResolvedValue({ error: null });
  state.signInWithOtp.mockReset().mockResolvedValue({ error: null });
  state.inviteMember.mockReset().mockResolvedValue(INVITATION);
  state.inviteExistingEmployee.mockReset().mockResolvedValue(INVITATION);
  state.linkInvitedUser.mockReset().mockResolvedValue("membership");
  state.revokeInvitation.mockReset().mockResolvedValue(undefined);
  state.resendInvitation.mockReset().mockResolvedValue("jan@demo.test");
  state.confirmInvitationResent.mockReset().mockResolvedValue(undefined);
  state.invitedAuthUserId.mockReset().mockResolvedValue(USER);
});

/** The new login: confirmed, so a code can be asked for later, and without a password. */
const NEW_LOGIN = { email: "jan@demo.test", email_confirm: true };
const INVITATION_MAIL = {
  email: "jan@demo.test",
  options: { shouldCreateUser: false, emailRedirectTo: "cloxa://uitnodiging" },
};
const mailLimit = {
  error: { code: "over_email_send_rate_limit", status: 429, message: "x" },
};

const emailExists = {
  data: { user: null },
  error: { code: "email_exists", message: "x" },
};

describe("sendInviteToExisting", () => {
  const EXISTING = {
    employeeId: "7f1c6a52-4c1e-4a7e-9a55-3f7f1b2f0a04",
    email: " Jan@Demo.test ",
  };

  it("invites the existing record and runs the same mail steps", async () => {
    await expect(sendInviteToExisting(CALLER, EXISTING)).resolves.toEqual({
      invitationId: INVITATION,
    });
    expect(state.inviteExistingEmployee).toHaveBeenCalledWith(CALLER, EXISTING);
    expect(state.inviteMember).not.toHaveBeenCalled();
    expect(state.createUser).toHaveBeenCalledWith(NEW_LOGIN);
    expect(state.linkInvitedUser).toHaveBeenCalledWith(expect.anything(), {
      invitationId: INVITATION,
      userId: USER,
    });
  });

  it("revokes the invitation after a failed mail, and a refusal of the database stays one", async () => {
    state.createUser.mockResolvedValue({
      data: { user: null },
      error: { code: "unexpected_failure", message: "x" },
    });
    await expect(sendInviteToExisting(CALLER, EXISTING)).rejects.toBeInstanceOf(
      InviteDeliveryError,
    );
    expect(state.revokeInvitation).toHaveBeenCalledWith(CALLER, { id: INVITATION });

    state.revokeInvitation.mockClear();
    state.inviteExistingEmployee.mockRejectedValue(
      new RpcError("rpc_invite_existing_employee", {
        message: "employee_has_login",
        code: "55000",
      }),
    );
    const failure = await sendInviteToExisting(CALLER, EXISTING).catch(
      (error: unknown) => error,
    );
    expect(mapInviteError(failure)).toBe("manageEmployee.inviteErrorHasLogin");
    expect(state.revokeInvitation).not.toHaveBeenCalled();
  });
});

describe("sendInvite", () => {
  it("invites a new person and links the new login", async () => {
    await expect(sendInvite(CALLER, INPUT)).resolves.toEqual({
      invitationId: INVITATION,
    });
    expect(state.createUser).toHaveBeenCalledWith(NEW_LOGIN);
    expect(state.linkInvitedUser).toHaveBeenCalledWith(expect.anything(), {
      invitationId: INVITATION,
      userId: USER,
    });
    expect(state.signInWithOtp).toHaveBeenCalledWith(INVITATION_MAIL);
    expect(state.deleteUser).not.toHaveBeenCalled();
  });

  it("removes the login it just made when no mail went out or the link is refused", async () => {
    state.signInWithOtp.mockResolvedValueOnce({
      error: { code: "smtp_error", status: 500, message: "x" },
    });
    await expect(sendInvite(CALLER, INPUT)).rejects.toBeInstanceOf(InviteDeliveryError);
    expect(state.linkInvitedUser).not.toHaveBeenCalled();
    expect(state.deleteUser).toHaveBeenCalledWith(USER);
    expect(state.revokeInvitation).toHaveBeenCalledWith(CALLER, { id: INVITATION });

    state.deleteUser.mockClear();
    state.linkInvitedUser.mockRejectedValue(
      new RpcError("rpc_link_invited_user", {
        message: "employee_unavailable",
        code: "55000",
      }),
    );
    const failure = await sendInvite(CALLER, INPUT).catch((error: unknown) => error);
    expect(mapInviteError(failure)).toBe("manageTeam.errorPersonLeft");
    expect(state.deleteUser).toHaveBeenCalledWith(USER);
  });

  it("reports a login it could not remove again", async () => {
    state.signInWithOtp.mockResolvedValueOnce({
      error: { code: "smtp_error", status: 500, message: "x" },
    });
    state.deleteUser.mockResolvedValueOnce({ error: { code: "unexpected_failure" } });
    await expect(sendInvite(CALLER, INPUT)).rejects.toBeInstanceOf(InviteDeliveryError);
    expect(state.opsReports).toEqual([
      ["invite_delivery", "unexpected_failure"],
      ["invite_delivery", "smtp_error"],
    ]);
  });

  it("links the existing login and sends the same invitation mail on email_exists", async () => {
    state.createUser.mockResolvedValue(emailExists);

    await expect(sendInvite(CALLER, INPUT)).resolves.toEqual({
      invitationId: INVITATION,
    });
    expect(state.invitedAuthUserId).toHaveBeenCalledWith(expect.anything(), {
      invitationId: INVITATION,
    });
    expect(state.linkInvitedUser).toHaveBeenCalledWith(expect.anything(), {
      invitationId: INVITATION,
      userId: USER,
    });
    expect(state.signInWithOtp).toHaveBeenCalledWith(INVITATION_MAIL);
    // Someone's own login: never changed, never removed.
    expect(state.updateUserById).not.toHaveBeenCalled();
    expect(state.deleteUser).not.toHaveBeenCalled();
    expect(state.calls).toEqual(["otp-sender:203.0.113.7"]);
    expect(state.revokeInvitation).not.toHaveBeenCalled();
  });

  it("confirms a login that was invited before and never came in, so it can get codes", async () => {
    state.createUser.mockResolvedValue(emailExists);
    state.getUserById.mockResolvedValue({ data: { user: { id: USER } }, error: null });
    await sendInvite(CALLER, INPUT);
    expect(state.updateUserById).toHaveBeenCalledWith(USER, { email_confirm: true });
    expect(state.signInWithOtp).toHaveBeenCalledWith(INVITATION_MAIL);
  });

  it("revokes the invitation and reports a delivery failure when the mail fails", async () => {
    state.createUser.mockResolvedValue(emailExists);
    state.signInWithOtp.mockResolvedValue({
      error: { code: "smtp_error", status: 500, message: "jan@demo.test" },
    });

    const failure = await sendInvite(CALLER, INPUT).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(InviteDeliveryError);
    expect(mapInviteError(failure)).toBe("manageTeam.errorEmailDelivery");
    expect(state.revokeInvitation).toHaveBeenCalledWith(CALLER, { id: INVITATION });
    expect(state.opsReports).toEqual([["invite_delivery", "smtp_error"]]);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      "demo.test",
    );
  });

  it("keeps the invitation open when Supabase's mail limit is reached", async () => {
    state.signInWithOtp.mockResolvedValue(mailLimit);

    const failure = await sendInvite(CALLER, INPUT).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(InviteDeliveryError);
    expect((failure as InstanceType<typeof InviteDeliveryError>).reason).toBe(
      "mail_rate_limited",
    );
    expect(mapInviteError(failure)).toBe("manageTeam.errorMailLimit");
    expect(state.revokeInvitation).not.toHaveBeenCalled();
    // The person can already ask for a code on the login page.
    expect(state.linkInvitedUser).toHaveBeenCalledTimes(1);
    expect(state.deleteUser).not.toHaveBeenCalled();
    expect(state.opsReports).toEqual([
      ["invite_delivery", "over_email_send_rate_limit"],
    ]);
  });

  it("treats an unknown auth error or a missing existing user as a delivery failure", async () => {
    state.createUser.mockResolvedValue({
      data: { user: null },
      error: { code: "unexpected_failure", message: "x" },
    });
    await expect(sendInvite(CALLER, INPUT)).rejects.toBeInstanceOf(InviteDeliveryError);

    state.createUser.mockResolvedValue(emailExists);
    state.invitedAuthUserId.mockResolvedValue(null);
    await expect(sendInvite(CALLER, INPUT)).rejects.toBeInstanceOf(InviteDeliveryError);
    expect(state.linkInvitedUser).not.toHaveBeenCalled();
  });

  it("keeps a database refusal of the invite as it is, without revoking", async () => {
    state.inviteMember.mockRejectedValue(
      new RpcError("rpc_invite_member", { message: "already_invited", code: "23505" }),
    );
    const failure = await sendInvite(CALLER, INPUT).catch((error: unknown) => error);
    expect(mapInviteError(failure)).toBe("manageTeam.errorEmailInUse");
    expect(state.createUser).not.toHaveBeenCalled();
    expect(state.revokeInvitation).not.toHaveBeenCalled();
  });
});

describe("resendInviteMail", () => {
  it("renews first, then mails the address the database named", async () => {
    await expect(resendInviteMail(CALLER, INVITATION)).resolves.toEqual({
      invitationId: INVITATION,
    });
    expect(state.resendInvitation).toHaveBeenCalledWith(CALLER, { id: INVITATION });
    expect(state.createUser).toHaveBeenCalledWith(NEW_LOGIN);
    // Only after the mail went out.
    expect(state.confirmInvitationResent).toHaveBeenCalledWith(CALLER, {
      id: INVITATION,
    });
  });

  it("sends the sign-in mail when the person already has a login", async () => {
    state.createUser.mockResolvedValue(emailExists);
    await expect(resendInviteMail(CALLER, INVITATION)).resolves.toEqual({
      invitationId: INVITATION,
    });
    expect(state.signInWithOtp).toHaveBeenCalledTimes(1);
  });

  it("does not revoke when the mail fails, and passes the cooldown on", async () => {
    state.createUser.mockRejectedValue(new Error("smtp down"));
    await expect(resendInviteMail(CALLER, INVITATION)).rejects.toBeInstanceOf(
      InviteDeliveryError,
    );
    expect(state.opsReports).toEqual([["invite_delivery", "unknown"]]);
    expect(state.revokeInvitation).not.toHaveBeenCalled();
    expect(state.confirmInvitationResent).not.toHaveBeenCalled();

    state.resendInvitation.mockRejectedValue(
      new RpcError("rpc_resend_invitation", {
        message: "resend_too_soon",
        code: "54000",
      }),
    );
    const failure = await resendInviteMail(CALLER, INVITATION).catch(
      (error: unknown) => error,
    );
    expect(mapInviteError(failure)).toBe("manageTeam.errorResendTooSoon");
  });

  it("names the mail limit on a resend too", async () => {
    state.createUser.mockResolvedValue(emailExists);
    state.signInWithOtp.mockResolvedValue({
      error: { code: "over_email_send_rate_limit", status: 429 },
    });
    const failure = await resendInviteMail(CALLER, INVITATION).catch(
      (error: unknown) => error,
    );
    expect(mapInviteError(failure)).toBe("manageTeam.errorMailLimit");
    expect(state.confirmInvitationResent).not.toHaveBeenCalled();
  });
});
