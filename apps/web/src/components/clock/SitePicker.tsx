import { MapPin } from "lucide-react";

import { t } from "@cloxa/i18n";

import { AccountButton } from "../employee/Account";
import { List, Row, Section } from "../ui/List";
import { NavBar } from "../ui/NavBar";

export interface SitePickerOption {
  readonly id: string;
  readonly name: string;
}

export interface SitePickerProps {
  sites: readonly SitePickerOption[];
  /**
   * The site clocked at now, when changing it ("Andere locatie"): marked as
   * the current one, with a way back to Klok. `null` for the first choice.
   */
  currentSiteId?: string | null;
  action: (formData: FormData) => void | Promise<void>;
}

/**
 * Shown to an employee assigned to more than one site until they pick one
 * (remembered in a cookie), and again on demand while not working. One row
 * per site: no dropdown, no typing.
 */
export function SitePicker({ sites, currentSiteId = null, action }: SitePickerProps) {
  const changing = currentSiteId !== null;
  return (
    <div className="flex flex-1 flex-col">
      <NavBar
        title={t("sitePicker.title")}
        {...(changing ? { back: { href: "/app", label: t("bottomNav.clock") } } : {})}
        trailing={<AccountButton placement="bar" />}
      />
      {/* One form per site; the rows submit them via `form=` (a form can't sit in a list). */}
      {sites.map((site) => (
        <form key={site.id} id={`site-${site.id}`} action={action} hidden>
          <input type="hidden" name="siteId" value={site.id} />
        </form>
      ))}
      <List className="pb-10">
        <Section footer={t(changing ? "sitePicker.changeIntro" : "sitePicker.intro")}>
          {sites.map((site) => {
            const current = site.id === currentSiteId;
            return (
              <Row
                key={site.id}
                type="submit"
                form={`site-${site.id}`}
                icon={MapPin}
                title={site.name}
                subtitle={current ? t("sitePicker.current") : undefined}
                checked={changing ? current : undefined}
                chevron={!changing}
              />
            );
          })}
        </Section>
      </List>
    </div>
  );
}
