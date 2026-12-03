import "server-only";

import {
  invitedAuthUserId,
  inviteMember,
  linkInvitedUser,
  resendInvitation,
  revokeInvitation,
  RpcError,
  type CloxaClient,
  type InviteMemberInput,
} from "@cloxa/db";

import { requestClientIp } from "@/lib/auth/limiter";
import { createOtpSender, createServiceClient } from "@/lib/supabase/server";

import { InviteDeliveryError } from "./errors";

export interface SendInviteResult {
  readonly invitationId: string;
  /** The e-mail already had a login: it got the sign-in mail instead of an invite. */
  readonly existingAccount: boolean;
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
async function deliverInvite(
  invitationId: string,
  email: string,
): Promise<{ existingAccount: boolean }> {
  const service = createServiceClient();
  try {
    const { data, error } = await service.auth.admin.inviteUserByEmail(email);
    if (!error && data.user) {
      await linkInvitedUser(service, { invitationId, userId: data.user.id });
      return { existingAccount: false };
    }
    if (error?.code !== "email_exists") {
      throw error ?? new Error("invite_user_by_email_failed");
    }

    const userId = await invitedAuthUserId(service, { invitationId });
    if (userId === null) throw new Error("invited_user_not_found");
    await linkInvitedUser(service, { invitationId, userId });
    await sendSignInMail(email);
    return { existingAccount: true };
  } catch (error) {
    if (error instanceof RpcError) throw error;
    throw new InviteDeliveryError();
  }
}

/**
 * The **only** place the service-role key is used to act on a user's
 * behalf, and only after `rpc_invite_member` (the caller's own, RLS-scoped
 * session) already succeeded. On email failure the invitation is revoked,
 * so a caller never sees a dangling "uitgenodigd" row with no email sent.
 */
export async function sendInvite(
  callerClient: CloxaClient,
  input: InviteMemberInput,
): Promise<SendInviteResult> {
  const invitationId = await inviteMember(callerClient, input);

  try {
    const { existingAccount } = await deliverInvite(
      invitationId,
      input.email.trim().toLowerCase(),
    );
    return { invitationId, existingAccount };
  } catch (error) {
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
 * mail steps run. A failed mail leaves the invitation open for another try.
 */
export async function resendInviteMail(
  callerClient: CloxaClient,
  invitationId: string,
): Promise<SendInviteResult> {
  const email = await resendInvitation(callerClient, { id: invitationId });
  const { existingAccount } = await deliverInvite(invitationId, email);
  return { invitationId, existingAccount };
}
