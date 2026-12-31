import { t } from "@cloxa/i18n";

import { PIN_EXPLANATION } from "@/components/kiosk/pin-layout";
import { PinForm } from "@/components/kiosk/PinForm";
import { cx } from "@/components/ui/cx";
import { NavBar } from "@/components/ui/NavBar";
import { TASK_GRID } from "@/components/ui/page-columns";
import { PageContent } from "@/components/ui/PageContent";
import { requireEmployeeArea } from "@/lib/auth/context";
import { previewHold } from "@/lib/preview";
import { createClient } from "@/lib/supabase/server";

import { setMyPinAction } from "../actions";
import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle("kiosk.pinSettingsHeading");

/** `/app/instellingen/pincode`: choose the PIN used on the kiosk tablet. */
export default async function KioskPinPage() {
  const context = await requireEmployeeArea();
  await previewHold();
  const supabase = await createClient();

  // Whether a PIN is set, never the PIN (the hash column is not even granted).
  const { data: pin, error } = await supabase
    .from("employee_pins")
    .select("set_at")
    .eq("employee_id", context.employeeId)
    .maybeSingle();
  if (error) throw new Error(`employee_pins_unavailable:${error.code}`);

  return (
    <PageContent className="flex flex-1 flex-col">
      <NavBar
        title={t("kiosk.pinSettingsHeading")}
        back={{ href: "/app/instellingen", label: t("bottomNav.me") }}
      />
      <div
        className={cx(TASK_GRID, "flex-1 px-gutter md:px-gutter-desktop xl:flex-none")}
      >
        <div className={PIN_EXPLANATION}>
          <p>{t("kiosk.pinSettingsIntro")}</p>
          <p>{t("kiosk.pinAllEmployers")}</p>
          {pin ? <p className="font-medium text-ink">{t("kiosk.pinIsSet")}</p> : null}
        </div>
        <PinForm
          id="my-pin"
          variant="list"
          submitLabel={t("kiosk.pinSubmit")}
          savedMessage={t("kiosk.pinSaved")}
          action={setMyPinAction}
        />
      </div>
    </PageContent>
  );
}
