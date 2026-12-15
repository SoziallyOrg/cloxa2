"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { t, type CatalogKey } from "@cloxa/i18n";

import type { PairingCodeResult } from "@/app/manage/(beveiligd)/meer/kiosks/actions";
import { APP_UPDATED_KEY, callAction } from "@/lib/actions/call";

import { ErrorNotice, ReloadButton, ReloadIfUpdated } from "../ui/ActionError";
import { ActionSheet } from "../ui/ActionSheet";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { Badge, Td, Tr } from "../ui/DataTable";
import { Field } from "../ui/Field";
import { Row } from "../ui/List";
import { NavBarButton } from "../ui/NavBar";
import { Sheet } from "../ui/Sheet";
import { inputClassName, TextInput } from "../ui/TextInput";
import { PairingCodeCard } from "./PairingCodeCard";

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
 * "Nieuwe kiosk" in the navigation bar. The sheet asks for a site and a
 * name; its answer is the pairing code, shown once, in the same sheet.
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
      <Sheet
        open={open}
        onClose={() => {
          // The code is shown once: nothing of it stays in the closed sheet.
          setOpen(false);
          setCreated(null);
          setName("");
          setErrorKey(null);
        }}
        title={t("manageKiosks.newSheetTitle")}
        closeLabel={created ? t("ui.done") : t("ui.cancel")}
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
              <select
                value={siteId}
                onChange={(event) => setSiteId(event.target.value)}
                className={inputClassName}
              >
                {sites.map((site) => (
                  <option key={site.id} value={site.id}>
                    {site.name}
                  </option>
                ))}
              </select>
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
      </Sheet>
    </>
  );
}

export interface KioskRowProps {
  deviceId: string;
  deviceName: string;
  /** "Laatst gezien: …" or "Nog niet gekoppeld". */
  subtitle: string;
  statusLabel: string;
  /** Revoked kiosks are a plain row: nothing left to do. */
  active: boolean;
  /** A deactivated site gets no new pairing codes. */
  siteActive: boolean;
  /** Locked after too many wrong PINs: offers "Pauze opheffen". */
  paused: boolean;
  pairUrl: string;
  newCodeAction: (deviceId: string) => Promise<PairingCodeResult>;
  unpauseAction: (
    formData: FormData,
  ) => Promise<{ ok: boolean; errorKey?: CatalogKey }>;
  revokeAction: (formData: FormData) => Promise<void>;
}

/**
 * The choices for one tablet, shared by the phone row and the desktop table
 * row: lifting a pause, a new pairing code (for a replacement tablet) or
 * revoking it, which asks once more in an alert.
 */
function useKioskDevice({
  deviceId,
  deviceName,
  siteActive,
  paused,
  pairUrl,
  newCodeAction,
  unpauseAction,
  revokeAction,
}: KioskRowProps) {
  const [choosing, setChoosing] = useState(false);
  const [confirming, setConfirming] = useState(false);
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

  function unpause() {
    setErrorKey(null);
    startTransition(async () => {
      const formData = new FormData();
      formData.set("deviceId", deviceId);
      const call = await callAction(
        () => unpauseAction(formData),
        "manageKiosks.errorGeneric",
      );
      const result = call.ok ? call.value : call;
      if (!result.ok) setErrorKey(result.errorKey ?? "manageKiosks.errorGeneric");
    });
  }

  function revoke() {
    setErrorKey(null);
    startTransition(async () => {
      const formData = new FormData();
      formData.set("deviceId", deviceId);
      const call = await callAction(
        () => revokeAction(formData),
        "manageKiosks.errorGeneric",
      );
      if (!call.ok) setErrorKey(call.errorKey);
    });
  }

  const dialogs = (
    <>
      <ActionSheet
        open={choosing}
        onClose={() => setChoosing(false)}
        title={deviceName}
        actions={[
          ...(paused
            ? [
                {
                  key: "unpause",
                  label: t("manageKiosks.unpause"),
                  preferred: true,
                  onSelect: unpause,
                },
              ]
            : []),
          ...(siteActive
            ? [{ key: "code", label: t("manageKiosks.newCode"), onSelect: newCode }]
            : []),
          {
            key: "revoke",
            label: t("manageKiosks.revoke"),
            destructive: true,
            onSelect: () => setConfirming(true),
          },
        ]}
      />
      <Alert
        open={confirming}
        onClose={() => setConfirming(false)}
        title={t("manageKiosks.revokeTitle", { name: deviceName })}
        message={t("manageKiosks.revokeBody")}
        confirmLabel={t("manageKiosks.revokeConfirmButton")}
        destructive
        onConfirm={revoke}
      />
      <Sheet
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
      </Sheet>
    </>
  );

  return { setChoosing, pending, errorKey, dialogs };
}

/** One tablet on a phone: a row. Tapping it offers the choices. */
export function KioskRow(props: KioskRowProps) {
  const { deviceName, subtitle, statusLabel, active } = props;
  const { setChoosing, pending, errorKey, dialogs } = useKioskDevice(props);

  if (!active) {
    return <Row title={deviceName} subtitle={subtitle} value={statusLabel} />;
  }

  return (
    <>
      <Row
        title={deviceName}
        subtitle={errorKey ? t(errorKey) : subtitle}
        value={statusLabel}
        action={t("ui.change")}
        aria-haspopup="dialog"
        aria-busy={pending || undefined}
        disabled={pending}
        onClick={() => setChoosing(true)}
      />
      {/* The dialogs sit in a presentational item: a <ul> only holds <li>s. */}
      <li role="presentation" className="contents">
        {dialogs}
      </li>
      {errorKey === APP_UPDATED_KEY ? (
        <li className="px-4 py-3">
          <ReloadButton />
        </li>
      ) : null}
    </>
  );
}

/** One tablet on desktop: a table row, with "Beheren" for the same choices. */
export function KioskTableRow(props: KioskRowProps & { siteName: string }) {
  const { deviceName, subtitle, statusLabel, active, siteActive, paused, siteName } =
    props;
  const { setChoosing, pending, errorKey, dialogs } = useKioskDevice(props);

  return (
    <Tr>
      <Td className="font-bold">{deviceName}</Td>
      <Td>{siteName}</Td>
      <Td>
        <Badge tone={!active || !siteActive ? "neutral" : paused ? "break" : "forest"}>
          {statusLabel}
        </Badge>
      </Td>
      <Td className="text-ink-2">
        {errorKey ? (
          <span className="flex flex-col items-start gap-2">
            <span role="alert">{t(errorKey)}</span>
            <ReloadIfUpdated errorKey={errorKey} />
          </span>
        ) : (
          subtitle
        )}
      </Td>
      <Td align="right">
        {active ? (
          <>
            <Button
              variant="secondary"
              size="sm"
              aria-haspopup="dialog"
              loading={pending}
              onClick={() => setChoosing(true)}
            >
              {t("manageKiosks.manage")}
            </Button>
            {dialogs}
          </>
        ) : null}
      </Td>
    </Tr>
  );
}
