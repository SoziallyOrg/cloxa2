import { t } from "@cloxa/i18n";

import { AuthShell } from "@/components/auth/AuthShell";
import { SessionActions } from "@/components/auth/SessionActions";
import { SkeletonList, SkeletonRegion } from "@/components/ui/Skeleton";

/**
 * Kies je organisatie while it loads: the page's own frame, with only the
 * organizations still to come. The intro is the one without invitations, the
 * usual case.
 */
export default function ChooseOrganizationLoading() {
  return (
    <AuthShell
      tone="grouped"
      title={t("chooseOrg.title")}
      intro={<p className="text-body text-ink-2">{t("chooseOrg.intro")}</p>}
    >
      <SkeletonRegion>
        <SkeletonList rows={2} icon subtitle />
      </SkeletonRegion>
      <SessionActions />
    </AuthShell>
  );
}
