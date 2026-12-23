import { t } from "@cloxa/i18n";

import { AccountButton } from "../employee/Account";
import { NavBar } from "../ui/NavBar";
import { SitePickerRows } from "./SitePickerRows";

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
      <SitePickerRows sites={sites} currentSiteId={currentSiteId} action={action} />
    </div>
  );
}
