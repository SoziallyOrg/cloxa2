import { t } from "@cloxa/i18n";

import {
  ExportFormSkeleton,
  ExportHistorySkeleton,
} from "@/components/exports/ExportSkeletons";
import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";

/** Exports while they load: the same two blocks the page streams in. */
export default function ExportsLoading() {
  return (
    <PageContent>
      <NavBar
        title={t("exports.heading")}
        subtitle={t("exports.intro")}
        back={{
          href: "/manage/meer",
          label: t("manageMore.heading"),
          phoneOnly: true,
        }}
      />
      <div className="flex flex-col gap-7 px-gutter pb-10 md:px-gutter-desktop">
        <ExportFormSkeleton />
        <ExportHistorySkeleton />
      </div>
    </PageContent>
  );
}
