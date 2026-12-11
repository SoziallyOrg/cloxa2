"use client";

import { chooseOrganization } from "@/lib/auth/actions/session";
import { clearShellCache } from "@/lib/offline/browser";

/**
 * The hidden form behind one chooser row (the row submits it via `form=`; a
 * form can't sit in a list). Clears the cached app shell first, as signing
 * out does, so an offline open of /app can't show the other organization's
 * screen. The session itself (also an MFA one) carries over.
 */
export function ChooseOrgForm({
  id,
  organizationId,
}: {
  id: string;
  organizationId: string;
}) {
  async function choose(formData: FormData): Promise<void> {
    await clearShellCache();
    await chooseOrganization(formData);
  }

  return (
    <form id={id} action={choose} hidden>
      <input type="hidden" name="organizationId" value={organizationId} />
    </form>
  );
}
