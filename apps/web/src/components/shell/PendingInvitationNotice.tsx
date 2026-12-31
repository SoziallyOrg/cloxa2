import Link from "next/link";

import { t } from "@cloxa/i18n";

import type { PendingInvitation } from "@/lib/auth/pending-invitations";

import { buttonClassName } from "../ui/Button";
import { Notice } from "../ui/Notice";

/**
 * One notice above /app and /manage while an invitation from another
 * organization waits: it never blocks the current one (ADR 012). Only the
 * invited person sees it: the list comes from their own login.
 */
export function PendingInvitationNotice({
  invitations,
}: {
  invitations: readonly PendingInvitation[];
}) {
  const first = invitations[0];
  if (!first) return null;

  return (
    <div className="px-gutter pt-4 md:px-gutter-desktop">
      <Notice
        tone="info"
        autoFocus={false}
        action={
          <Link href="/kies-organisatie" className={buttonClassName("secondary", "sm")}>
            {t("shell.invitationNoticeAction")}
          </Link>
        }
      >
        {invitations.length === 1
          ? t("shell.invitationNotice", { organization: first.organizationName })
          : t("shell.invitationNoticeMany", { count: invitations.length })}
      </Notice>
    </div>
  );
}
