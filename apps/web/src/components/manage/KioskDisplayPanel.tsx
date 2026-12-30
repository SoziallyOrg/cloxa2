"use client";

import { useState, useTransition } from "react";

import type { KioskRosterView } from "@cloxa/db";
import { t, type CatalogKey } from "@cloxa/i18n";

import { callAction } from "@/lib/actions/call";

import type { KioskPlace } from "../kiosk/KioskTop";
import { ErrorNotice } from "../ui/ActionError";
import { Button } from "../ui/Button";
import { EditPanel } from "../ui/EditPanel";
import { Row, Section } from "../ui/List";
import { Switch } from "../ui/Switch";
import { KioskPreview } from "./KioskPreview";

export interface KioskDisplay {
  readonly rosterView: KioskRosterView;
  readonly showOwnHours: boolean;
}

export type KioskDisplayAction = (
  input: KioskDisplay & { deviceId: string },
) => Promise<{ ok: boolean; errorKey?: CatalogKey }>;

const VIEWS: readonly { value: KioskRosterView; label: CatalogKey }[] = [
  { value: "names", label: "manageKiosks.displayNames" },
  { value: "status", label: "manageKiosks.displayStatus" },
  { value: "times", label: "manageKiosks.displayTimes" },
];

/** What one tablet shows on its start screen and after the PIN. */
export function KioskDisplayPanel({
  open,
  onClose,
  deviceId,
  deviceName,
  place,
  display,
  action,
}: {
  open: boolean;
  onClose: () => void;
  deviceId: string;
  deviceName: string;
  /** Whose tablet it is and where: on its top bar, also in the example. */
  place: KioskPlace;
  display: KioskDisplay;
  action: KioskDisplayAction;
}) {
  const [rosterView, setRosterView] = useState(display.rosterView);
  const [showOwnHours, setShowOwnHours] = useState(display.showOwnHours);
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setErrorKey(null);
    startTransition(async () => {
      const call = await callAction(
        () => action({ deviceId, rosterView, showOwnHours }),
        "manageKiosks.errorGeneric",
      );
      const result = call.ok ? call.value : call;
      if (result.ok) onClose();
      else setErrorKey(result.errorKey ?? "manageKiosks.errorGeneric");
    });
  }

  return (
    <EditPanel
      open={open}
      onClose={onClose}
      title={t("manageKiosks.display")}
      description={deviceName}
      closeLabel={t("ui.cancel")}
      wide
      dirty={rosterView !== display.rosterView || showOwnHours !== display.showOwnHours}
    >
      <div className="grid gap-7 xl:grid-cols-[21rem_minmax(0,1fr)] xl:items-start">
        <form onSubmit={submit} className="flex min-w-0 flex-col gap-6">
          <p className="text-body text-ink-2">{t("manageKiosks.displayBody")}</p>
          {errorKey ? <ErrorNotice errorKey={errorKey} /> : null}
          <Section header={t("manageKiosks.displayRosterLabel")}>
            {VIEWS.map((view) => (
              <Row
                key={view.value}
                title={t(view.label)}
                wrap
                checked={rosterView === view.value}
                aria-pressed={rosterView === view.value}
                onClick={() => setRosterView(view.value)}
              />
            ))}
          </Section>
          {rosterView === "names" ? null : (
            <p className="-mt-3 text-subhead text-ink-2">
              {t(
                rosterView === "times"
                  ? "manageKiosks.displayTimesHint"
                  : "manageKiosks.displayStatusHint",
              )}
            </p>
          )}
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 flex-col gap-1">
              <p className="text-body font-semibold">
                {t("manageKiosks.displayOwnLabel")}
              </p>
              <p className="text-subhead text-ink-2">
                {t("manageKiosks.displayOwnHint")}
              </p>
            </div>
            <Switch
              label={t("manageKiosks.displayOwnLabel")}
              checked={showOwnHours}
              onCheckedChange={setShowOwnHours}
            />
          </div>
          <Button type="submit" wide loading={pending}>
            {t("manageKiosks.displaySave")}
          </Button>
        </form>
        <KioskPreview
          place={place}
          rosterView={rosterView}
          showOwnHours={showOwnHours}
        />
      </div>
    </EditPanel>
  );
}
