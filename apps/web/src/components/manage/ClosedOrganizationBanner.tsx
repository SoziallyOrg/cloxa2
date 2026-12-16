import Link from "next/link";

import { t } from "@cloxa/i18n";

import { Notice } from "@/components/ui/Notice";
import { buttonClassName } from "@/components/ui/Button";
import type { ClosedOrganizationNotice } from "@/lib/manage/closed-organization";

/**
 * Shown on every `/manage` page of a closed organization (ADR 018): when it
 * closed and until when owners and admins can still download their data. Only
 * they reach `/manage` any more: the closing suspended everyone else.
 */
export function ClosedOrganizationBanner({
  notice,
}: {
  notice: ClosedOrganizationNotice;
}) {
  return (
    <div className="mb-6">
      <Notice
        tone="info"
        autoFocus={false}
        action={
          <Link
            href="/manage/meer/exports"
            className={buttonClassName("secondary", "md")}
          >
            {t("closedOrg.manageBannerAction")}
          </Link>
        }
      >
        {t(
          notice.expired ? "closedOrg.manageBannerExpired" : "closedOrg.manageBanner",
          {
            closed: notice.closed,
            until: notice.until,
          },
        )}
      </Notice>
    </div>
  );
}
