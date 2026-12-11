import "server-only";

import {
  confirmInvitationResent,
  invitedAuthUserId,
  inviteExistingEmployee,
  inviteMember,
  linkInvitedUser,
  resendInvitation,
  revokeInvitation,
  RpcError,
  type CloxaClient,
  type InviteExistingEmployeeInput,
  type InviteMemberInput,
} from "@cloxa/db";

import { requestClientIp } from "@/lib/auth/limiter";
import { authErrorCode, isEmailSendRateLimited } from "@/lib/auth/supabase-errors";
import { reportOpsFailure } from "@/lib/monitoring/report";
import { createOtpSender, createServiceClient } from "@/lib/supabase/server";

import { InviteDeliveryError } from "./errors";

export interface SendInviteResult {
  readonly invitationId: string;
}

/**
 * The login mail (code and button) for an e-mail that already has a login. Sent
 * with the publishable key like the login page does, so it works on any device
 * and needs no extra mail setup. The invitation waits for them after signing in.
 */
async function sendSignInMail(email: string): Promise<void> {
  const { error } = await createOtpSender(await requestClientIp()).auth.signInWithOtp({
    email,
    options: { shouldCreateUser: false },
  });
  if (error) throw error;
}

/** A failed mail step as an InviteDeliveryError that keeps the error code (never the message). */
function toDeliveryError(error: unknown): InviteDeliveryError {
  const authError = (typeof error === "object" && error !== null ? error : {}) as {
    code?: unknown;
    status?: unknown;
  };
  const code =
    authError.code !== undefined || authError.status !== undefined
      ? authErrorCode(authError)
      : error instanceof Error && /^\w{1,64}$/.test(error.message)
        ? error.message
        : "unknown";
  return new InviteDeliveryError(
    isEmailSendRateLimited(authError) ? "mail_rate_limited" : "failed",
    code,
  );
}

/**
 * Mails the invitation and links it to the auth user, for a new person and for
 * one who already has a login (`email_exists`: an earlier invite that was revoked
 * or expired, or a worker in another organization). The existing user is found
 * through the invitation (`rpc_invited_auth_user_id`), never by listing users.
 * Linking is idempotent, so a resend repeats the same steps.
 *
 * Failures of the mail steps become an `InviteDeliveryError`; a refusal of the
 * database stays an `RpcError`.
 */
async function deliverInvite(invitationId: string, email: string): Promise<void> {
  const service = createServiceClient();
  try {
    const { data, error } = await service.auth.admin.inviteUserByEmail(email);
    if (!error && data.user) {
      await linkInvitedUser(service, { invitationId, userId: data.user.id });
      return;
    }
    if (error?.code !== "email_exists") {
      throw error ?? new Error("invite_user_by_email_failed");
    }

    const userId = await invitedAuthUserId(service, { invitationId });
    if (userId === null) throw new Error("invited_user_not_found");
    await linkInvitedUser(service, { invitationId, userId });
    await sendSignInMail(email);
  } catch (error) {
    if (error instanceof RpcError) throw error;
    const failure = toDeliveryError(error);
    console.error("invite_delivery_failed", failure.code);
    void reportOpsFailure("invite_delivery", failure.code);
    throw failure;
  }
}

/**
 * The **only** place the service-role key is used to act on a user's
 * behalf, and only after `rpc_invite_member` (the caller's own, RLS-scoped
 * session) already succeeded. On email failure the invitation is revoked,
 * so a caller never sees a dangling "uitgenodigd" row with no email sent.
 * Except when Supabase's hourly mail limit is reached: the invitation stays
 * open and the message says to use "Opnieuw versturen" later, so nothing has
 * to be typed again.
 */
export async function sendInvite(
  callerClient: CloxaClient,
  input: InviteMemberInput,
): Promise<SendInviteResult> {
  const invitationId = await inviteMember(callerClient, input);
  return mailOrRevoke(callerClient, invitationId, input.email);
}

/**
 * The same for a person who already exists (kiosk-only): the invitation binds to
 * their employee row, and the same mail steps follow. Revoking after a failed mail
 * only unlinks: the invitation is marked, so the person stays in service.
 */
export async function sendInviteToExisting(
  callerClient: CloxaClient,
  input: InviteExistingEmployeeInput,
): Promise<SendInviteResult> {
  const invitationId = await inviteExistingEmployee(callerClient, input);
  return mailOrRevoke(callerClient, invitationId, input.email);
}

async function mailOrRevoke(
  callerClient: CloxaClient,
  invitationId: string,
  email: string,
): Promise<SendInviteResult> {
  try {
    await deliverInvite(invitationId, email.trim().toLowerCase());
    return { invitationId };
  } catch (error) {
    if (error instanceof InviteDeliveryError && error.reason === "mail_rate_limited") {
      throw error;
    }
    try {
      await revokeInvitation(callerClient, { id: invitationId });
    } catch {
      // Best effort: the invitation stays open, but the failed email is the
      // real problem here and is already about to be thrown.
    }
    throw error;
  }
}

/**
 * "Opnieuw versturen": the database renews the open invitation (7 days, at most
 * once a minute, same scope as revoking) and names the address; then the same
 * mail steps run, and only a mail that went out is audited. A failed mail leaves
 * the invitation open for another try.
 */
export async function resendInviteMail(
  callerClient: CloxaClient,
  invitationId: string,
): Promise<SendInviteResult> {
  const email = await resendInvitation(callerClient, { id: invitationId });
  await deliverInvite(invitationId, email);
  await confirmInvitationResent(callerClient, { id: invitationId });
  return { invitationId };
}
