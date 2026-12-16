import "server-only";

import { myPendingInvitations, type CloxaClient } from "@cloxa/db";

export interface PendingInvitation {
  readonly id: string;
  readonly organizationName: string;
  readonly role: string;
}

/**
 * The invitations that wait for the signed-in person's own answer: a login
 * that already belongs to another organization is never joined to a new one
 * without asking (ADR 012). A failed read shows none, the person can still work.
 */
export async function loadPendingInvitations(
  supabase: CloxaClient,
): Promise<PendingInvitation[]> {
  try {
    const rows = await myPendingInvitations(supabase);
    return rows.map((row) => ({
      id: row.invitation_id,
      organizationName: row.organization_name,
      role: row.role,
    }));
  } catch (error) {
    console.error("pending_invitations_failed", (error as { code?: string }).code);
    return [];
  }
}
