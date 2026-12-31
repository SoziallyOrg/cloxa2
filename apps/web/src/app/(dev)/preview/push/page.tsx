import { CalendarDays, Clock } from "lucide-react";

import { t } from "@cloxa/i18n";

import { List, Row, Section } from "@/components/ui/List";
import { NavBar, NavBarButton } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";

/** A deeper page: the way back carries the name of the page before it. */
export default function PreviewPushedPage() {
  return (
    <PageContent>
      <NavBar
        title={t("preview.pushedTitle")}
        back={{ href: "/preview", label: t("preview.heading") }}
        trailing={
          <NavBarButton strong href="/preview">
            {t("ui.done")}
          </NavBarButton>
        }
      />
      <List className="pb-10">
        <Section footer={t("preview.pushedBody")}>
          <Row
            icon={Clock}
            title={t("preview.rowWeek")}
            value={t("preview.rowWeekValue")}
          />
          <Row
            icon={CalendarDays}
            title={t("preview.rowSite")}
            value={t("preview.rowSiteValue")}
          />
        </Section>
      </List>
    </PageContent>
  );
}
