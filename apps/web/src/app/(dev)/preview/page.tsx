import { t } from "@cloxa/i18n";

import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";

import { PreviewContent } from "./PreviewContent";

export default function PreviewPage() {
  return (
    <PageContent>
      <>
        <NavBar title={t("preview.heading")} subtitle={t("preview.fakeDataLabel")} />
        <PreviewContent />
      </>
    </PageContent>
  );
}
