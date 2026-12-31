import { t } from "@cloxa/i18n";

import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import {
  SkeletonAction,
  SkeletonList,
  SkeletonRegion,
  SkeletonTable,
  SkeletonText,
  SkeletonToolbar,
} from "@/components/ui/Skeleton";

/** Kiosks while they load: the intro, the status filter, then the table (groups per location below 1024px). */
export default function KiosksLoading() {
  return (
    <PageContent>
      <NavBar
        title={t("manageKiosks.heading")}
        back={{
          href: "/manage/meer",
          label: t("manageMore.heading"),
          phoneOnly: true,
        }}
        refresh
        trailing={<SkeletonAction />}
      />
      <SkeletonRegion className="flex flex-col gap-7 px-gutter pb-10 md:px-gutter-desktop">
        <SkeletonText lines={2} className="-mt-2 max-w-readable" />
        <SkeletonToolbar search={false} filters={false} />
        <div className="hidden lg:block">
          <SkeletonTable
            label={t("manageKiosks.heading")}
            rows={5}
            columns={[
              { header: t("manageKiosks.nameColumn") },
              { header: t("manageKiosks.siteLabel") },
              { header: t("manageKiosks.statusColumn"), chip: true },
              { header: t("manageKiosks.lastSeenColumn") },
              { empty: true },
            ]}
          />
        </div>
        <div className="flex flex-col gap-7 lg:hidden">
          <SkeletonList rows={2} header subtitle value />
          <SkeletonList rows={1} header subtitle value />
        </div>
      </SkeletonRegion>
    </PageContent>
  );
}
