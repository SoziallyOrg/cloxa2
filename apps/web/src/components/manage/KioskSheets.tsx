"use client";

import { useState, useTransition, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { ChevronDown } from "lucide-react";

import { t, type CatalogKey } from "@cloxa/i18n";

import type { PairingCodeResult } from "@/app/manage/(beveiligd)/meer/kiosks/actions";
import { callAction } from "@/lib/actions/call";
import { isFilteredHere } from "@/lib/nav/address";

import { ErrorLine, ErrorNotice } from "../ui/ActionError";
import { Alert } from "../ui/Alert";
import { Button, buttonClassName } from "../ui/Button";
import { cx } from "../ui/cx";
import { Badge, Td, Tr } from "../ui/DataTable";
import { EditPanel } from "../ui/EditPanel";
import { Field } from "../ui/Field";
import { Row } from "../ui/List";
import { NavBarButton } from "../ui/NavBar";
import { Popover, PopoverButton, PopoverHeading } from "../ui/Popover";
import { Modal } from "../ui/Modal";
import { Select } from "../ui/Select";
import { TextInput } from "../ui/TextInput";
import {
  KioskDisplayPanel,
  type KioskDisplay,
  type KioskDisplayAction,
} from "./KioskDisplayPanel";
import type { KioskPlace } from "../kiosk/KioskTop";
import { PairingCodeCard } from "./PairingCodeCard";

const KIOSKS_PATH = "/manage/meer/kiosks";

interface ShownCode {
  name: string;
  code: string;
  expiresAt: string;
}

export interface NewKioskProps {
  sites: readonly { id: string; name: string }[];
  pairUrl: string;
  action: (input: { siteId: string; name: string }) => Promise<PairingCodeResult>;
}

/**
 * "Nieuwe kiosk" in the navigation bar. The panel asks for a site and a
 * name; its answer is the pairing code, shown once, in the same panel.
 */
export function NewKiosk({ sites, pairUrl, action }: NewKioskProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [siteId, setSiteId] = useState(sites[0]?.id ?? "");
  const [name, setName] = useState("");
  const [pending, startTransition] = useTransition();
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);
  const [created, setCreated] = useState<ShownCode | null>(null);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setErrorKey(null);
    startTransition(async () => {
      const call = await callAction(
        () => action({ siteId, name }),
        "manageKiosks.errorGeneric",
      );
      const result = call.ok ? call.value : call;
      if (!result.ok || !result.code || !result.expiresAt) {
        setErrorKey(result.errorKey ?? "manageKiosks.errorGeneric");
        return;
      }
      setCreated({ name: name.trim(), code: result.code, expiresAt: result.expiresAt });
      setName("");
      // A filter could hide the new tablet: back to the plain list.
      if (isFilteredHere(KIOSKS_PATH)) router.replace(KIOSKS_PATH, { scroll: false });
      router.refresh();
    });
  }

  return (
    <>
      <NavBarButton
        strong
        aria-haspopup="dialog"
        onClick={() => {
          setCreated(null);
          setErrorKey(null);
          setOpen(true);
        }}
      >
        {t("manageKiosks.newAction")}
      </NavBarButton>
      <EditPanel
        open={open}
        onClose={() => {
          // The code is shown once: nothing of it stays in the closed panel.
          setOpen(false);
          setCreated(null);
          setName("");
          setErrorKey(null);
        }}
        title={t("manageKiosks.newSheetTitle")}
        closeLabel={created ? t("ui.done") : t("ui.cancel")}
        // The code is shown once: a stray click must not take it away.
        closeOutside={created === null}
      >
        {created ? (
          <PairingCodeCard
            deviceName={created.name}
            code={created.code}
            expiresAt={created.expiresAt}
            pairUrl={pairUrl}
          />
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-6">
            {errorKey ? <ErrorNotice errorKey={errorKey} /> : null}
            <Field id="kiosk-site" label={t("manageKiosks.siteLabel")}>
              <Select
                value={siteId}
                onChange={(event) => setSiteId(event.target.value)}
              >
                {sites.map((site) => (
                  <option key={site.id} value={site.id}>
                    {site.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              id="kiosk-name"
              label={t("manageKiosks.nameLabel")}
              hint={t("manageKiosks.nameHint")}
            >
              <TextInput
                value={name}
                maxLength={100}
                required
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            <Button type="submit" wide loading={pending}>
              {t("manageKiosks.createSubmit")}
            </Button>
          </form>
        )}
      </EditPanel>
    </>
  );
}

type DeviceActionResult = { ok: boolean; errorKey?: CatalogKey };

export interface KioskRowProps {
  deviceId: string;
  deviceName: string;
  /** For the example of what it shows. */
  place: KioskPlace;
  /** "Laatst gezien: …"; absent for a tablet that never connected. */
  subtitle?: string | undefined;
  statusLabel: string;
  /** Revoked kiosks are a plain row: nothing left to do. */
  active: boolean;
  /** A deactivated site gets no new pairing codes. */
  siteActive: boolean;
  /** Locked after too many wrong PINs: offers "Pauze opheffen". */
  paused: boolean;
  display: KioskDisplay;
  displayAction: KioskDisplayAction;
  pairUrl: string;
  newCodeAction: (deviceId: string) => Promise<PairingCodeResult>;
  unpauseAction: (formData: FormData) => Promise<DeviceActionResult>;
  revokeAction: (formData: FormData) => Promise<DeviceActionResult>;
}

/**
 * The choices for one tablet, shared by the phone row and the desktop table
 * row: lifting a pause, what the tablet shows, a new pairing code (for a replacement
 * tablet) or revoking it, which asks once more in an alert.
 */
function useKioskDevice({
  deviceId,
  deviceName,
  place,
  siteActive,
  paused,
  display,
  displayAction,
  pairUrl,
  newCodeAction,
  unpauseAction,
  revokeAction,
}: KioskRowProps) {
  const [confirming, setConfirming] = useState(false);
  const [changingDisplay, setChangingDisplay] = useState(false);
  const [code, setCode] = useState<ShownCode | null>(null);
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);
  const [pending, startTransition] = useTransition();

  function newCode() {
    setErrorKey(null);
    startTransition(async () => {
      const call = await callAction(
        () => newCodeAction(deviceId),
        "manageKiosks.errorGeneric",
      );
      const result = call.ok ? call.value : call;
      if (!result.ok || !result.code || !result.expiresAt) {
        setErrorKey(result.errorKey ?? "manageKiosks.errorGeneric");
        return;
      }
      setCode({ name: deviceName, code: result.code, expiresAt: result.expiresAt });
    });
  }

  /** Lifting a pause and revoking: the same call, the same answer. */
  function change(action: (formData: FormData) => Promise<DeviceActionResult>) {
    setErrorKey(null);
    startTransition(async () => {
      const formData = new FormData();
      formData.set("deviceId", deviceId);
      const call = await callAction(
        () => action(formData),
        "manageKiosks.errorGeneric",
      );
      const result = call.ok ? call.value : call;
      if (!result.ok) setErrorKey(result.errorKey ?? "manageKiosks.errorGeneric");
    });
  }

  /** The choices for this tablet, as a popover under `trigger`. */
  const menu = (trigger: ReactNode, triggerClassName: string) => (
    <Popover
      trigger={trigger}
      triggerClassName={triggerClassName}
      disabled={pending}
      label={deviceName}
      align="end"
    >
      <PopoverHeading>{deviceName}</PopoverHeading>
      {paused ? (
        <PopoverButton onClick={() => change(unpauseAction)}>
          {t("manageKiosks.unpause")}
        </PopoverButton>
      ) : null}
      <PopoverButton onClick={() => setChangingDisplay(true)}>
        {t("manageKiosks.display")}
      </PopoverButton>
      {siteActive ? (
        <PopoverButton onClick={newCode}>{t("manageKiosks.newCode")}</PopoverButton>
      ) : null}
      <PopoverButton destructive onClick={() => setConfirming(true)}>
        {t("manageKiosks.revoke")}
      </PopoverButton>
    </Popover>
  );

  // At the end of the page, not in the row: the phone list and the table are each
  // hidden at the other's width. A dialog in a hidden row stays modal, and turning
  // the tablet would leave a page that reacts to nothing.
  const dialogs = (
    <>
      <Alert
        open={confirming}
        onClose={() => setConfirming(false)}
        title={t("manageKiosks.revokeTitle", { name: deviceName })}
        message={t("manageKiosks.revokeBody")}
        confirmLabel={t("manageKiosks.revokeConfirmButton")}
        destructive
        onConfirm={() => change(revokeAction)}
      />
      {changingDisplay ? (
        <KioskDisplayPanel
          open
          onClose={() => setChangingDisplay(false)}
          deviceId={deviceId}
          deviceName={deviceName}
          place={place}
          display={display}
          action={displayAction}
        />
      ) : null}
      <Modal
        open={code !== null}
        onClose={() => setCode(null)}
        title={t("manageKiosks.newCode")}
        closeLabel={t("ui.done")}
      >
        {code ? (
          <PairingCodeCard
            deviceName={code.name}
            code={code.code}
            expiresAt={code.expiresAt}
            pairUrl={pairUrl}
            replacesTablet
          />
        ) : null}
      </Modal>
    </>
  );

  return {
    menu,
    pending,
    errorKey,
    dialogs:
      confirming || changingDisplay || code !== null
        ? createPortal(dialogs, document.body)
        : null,
  };
}

/** One tablet on a phone: a row with "Beheren", which offers the choices. */
export function KioskRow(props: KioskRowProps) {
  const { deviceName, subtitle, statusLabel, active } = props;
  const { menu, pending, errorKey, dialogs } = useKioskDevice(props);

  if (!active) {
    return <Row title={deviceName} subtitle={subtitle} value={statusLabel} />;
  }

  return (
    <>
      <Row
        title={deviceName}
        subtitle={subtitle}
        value={statusLabel}
        accessory={menu(
          <>
            {t("manageKiosks.manage")}
            <ChevronDown aria-hidden="true" className="size-4" strokeWidth={2.25} />
          </>,
          cx(
            "mr-2 shrink-0",
            buttonClassName("secondary", "sm"),
            pending && "opacity-60",
          ),
        )}
        aria-busy={pending || undefined}
      />
      {errorKey ? (
        // No line between the row and its own message.
        <li className="border-t-0! px-2 pb-3">
          <ErrorLine errorKey={errorKey} />
        </li>
      ) : null}
      {dialogs}
    </>
  );
}

/** One tablet on desktop: a table row, with "Beheren" for the same choices. */
export function KioskTableRow(props: KioskRowProps & { siteName: string }) {
  const { deviceName, subtitle, statusLabel, active, siteActive, paused, siteName } =
    props;
  // Only a tablet that works, or is paused, gets a colour.
  const quiet = !active || !siteActive || subtitle === undefined;
  const { menu, pending, errorKey, dialogs } = useKioskDevice(props);

  return (
    <Tr>
      <Td className="font-bold">{deviceName}</Td>
      <Td>{siteName}</Td>
      <Td>
        <Badge tone={quiet ? "neutral" : paused ? "break" : "forest"}>
          {statusLabel}
        </Badge>
      </Td>
      <Td className="text-ink-2">
        {errorKey ? <ErrorLine errorKey={errorKey} /> : (subtitle ?? t("common.none"))}
      </Td>
      <Td align="right">
        {active ? (
          <>
            {menu(
              <>
                {t("manageKiosks.manage")}
                <ChevronDown aria-hidden="true" className="size-4" strokeWidth={2.25} />
              </>,
              cx(buttonClassName("secondary", "sm"), pending && "opacity-60"),
            )}
            {dialogs}
          </>
        ) : null}
      </Td>
    </Tr>
  );
}
