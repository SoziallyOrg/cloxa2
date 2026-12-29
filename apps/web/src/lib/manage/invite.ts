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

import { INVITATION_MAIL_OPTIONS } from "@/lib/auth/invitation-mail";
import { requestClientIp } from "@/lib/auth/limiter";
import {
  authErrorCode,
  isAuthRateLimited,
  type AuthErrorLike,
} from "@/lib/auth/supabase-errors";
import { reportOpsFailure } from "@/lib/monitoring/report";
import { createOtpSender, createServiceClient } from "@/lib/supabase/server";

import { InviteDeliveryError } from "./errors";

export interface SendInviteResult {
  readonly invitationId: string;
}

type ServiceClient = ReturnType<typeof createServiceClient>;

/**
 * The invitation mail: a login mail (button) that says it is an invitation. Sent
 * with the publishable key like the login page does, so it works on any device.
 * The same mail for a new person and for someone who already has a login; the
 * invitation waits for them after signing in.
 */
async function sendInvitationMail(email: string): Promise<void> {
  const { error } = await createOtpSender(await requestClientIp()).auth.signInWithOtp({
    email,
    options: INVITATION_MAIL_OPTIONS,
  });
  if (error) throw error;
}

/** A failed mail step as an InviteDeliveryError that keeps the error code (never the message). */
function toDeliveryError(error: unknown): InviteDeliveryError {
  const authError = (
    typeof error === "object" && error !== null ? error : {}
  ) as AuthErrorLike;
  const code =
    authError.code !== undefined || authError.status !== undefined
      ? authErrorCode(authError)
      : error instanceof Error && /^\w{1,64}$/.test(error.message)
        ? error.message
        : "unknown";
  return new InviteDeliveryError(
    isAuthRateLimited(authError) ? "mail_rate_limited" : "failed",
    code,
  );
}

/**
 * Mails and links a login this call just made. When nothing went out, or the
 * database refuses the link, the login goes again: a mistyped address leaves
 * nothing behind. (The database refuses to delete a login that did get linked.)
 * At Supabase's mail limit the login stays and is linked: the invitation stays
 * open, and the person can already ask for a code on the login page.
 */
async function deliverToNewLogin(
  service: ServiceClient,
  invitationId: string,
  email: string,
  userId: string,
): Promise<void> {
  let limited: unknown = null;
  try {
    try {
      await sendInvitationMail(email);
    } catch (error) {
      if (!isAuthRateLimited(error as AuthErrorLike)) throw error;
      limited = error;
    }
    await linkInvitedUser(service, { invitationId, userId });
  } catch (error) {
    await removeNewLogin(service, userId);
    throw error;
  }
  if (limited !== null) throw limited;
}

/** Reported when it fails: no invitation points at that login, so nothing else finds it. */
async function removeNewLogin(service: ServiceClient, userId: string): Promise<void> {
  let failure: AuthErrorLike | null;
  try {
    failure = (await service.auth.admin.deleteUser(userId)).error;
  } catch (error) {
    failure = error as AuthErrorLike;
  }
  if (!failure) return;
  const code = failure.code ?? "delete_login_failed";
  console.error("invite_login_left_behind", code);
  void reportOpsFailure("invite_delivery", code);
}

/**
 * Supabase sends no login code to an unconfirmed login while sign-ups are off. Only
 * someone who was invited by an earlier release and never came in has one: confirm it.
 * This gives nobody access, a code from that mailbox is still the only way in.
 * A login that was confirmed before is not changed.
 */
async function ensureCanAskForCode(
  service: ServiceClient,
  userId: string,
): Promise<void> {
  const { data, error } = await service.auth.admin.getUserById(userId);
  if (error) throw error;
  if (data.user.email_confirmed_at) return;
  const { error: confirmError } = await service.auth.admin.updateUserById(userId, {
    email_confirm: true,
  });
  if (confirmError) throw confirmError;
}

/**
 * Mails the invitation and links it to the auth user, for a new person and for
 * one who already has a login (`email_exists`: an earlier invite that was revoked
 * or expired, or a worker in another organization). The existing user is found
 * through the invitation (`rpc_invited_auth_user_id`), never by listing users.
 * Linking is idempotent, so a resend repeats the same steps.
 *
 * A new login is made as confirmed, without a password, so that the person can ask
 * for a fresh code on the login page for as long as the invitation is open. (The link
 * of Supabase's own invite dies after 10 minutes, and an unconfirmed login never gets
 * a code.) The address is proven by using a code or button sent to it: until then
 * there is no session, and nothing can be read or accepted.
 *
 * Failures of the mail steps become an `InviteDeliveryError`; a refusal of the
 * database stays an `RpcError`.
 */
async function deliverInvite(invitationId: string, email: string): Promise<void> {
  const service = createServiceClient();
  try {
    const { data, error } = await service.auth.admin.createUser({
      email,
      email_confirm: true,
    });
    if (!error && data.user) {
      await deliverToNewLogin(service, invitationId, email, data.user.id);
      return;
    }
    if (error?.code !== "email_exists") {
      throw error ?? new Error("create_user_failed");
    }

    const userId = await invitedAuthUserId(service, { invitationId });
    if (userId === null) throw new Error("invited_user_not_found");
    await linkInvitedUser(service, { invitationId, userId });
    await ensureCanAskForCode(service, userId);
    await sendInvitationMail(email);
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
 * Except when one of Supabase's mail limits is reached: the invitation stays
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
