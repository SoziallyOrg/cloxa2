"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { t, type CatalogKey } from "@cloxa/i18n";

import type { StaffActionResult } from "@/app/manage/(beveiligd)/team/actions";
import { callAction } from "@/lib/actions/call";
import type { PinActionResult } from "@/lib/kiosk/pin";
import type { StaffFormInput } from "@/lib/manage/people-form";

import { PinForm } from "../kiosk/PinForm";
import { ErrorNotice } from "../ui/ActionError";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import { EditPanel } from "../ui/EditPanel";
import { NavBarButton } from "../ui/NavBar";
import { TextInput } from "../ui/TextInput";
import { SitePicker, type SitePickerSite } from "./SitePicker";
import { StatuteSelect } from "./StatuteSelect";

export interface StaffSheetProps {
  sites: readonly SitePickerSite[];
  addAction: (input: StaffFormInput) => Promise<StaffActionResult>;
  /** The existing manager PIN action (`setEmployeePinAction`), called for the new person. */
  pinAction: (
    employeeId: string,
    input: { pin: string; confirmation: string },
  ) => Promise<PinActionResult>;
}

interface Created {
  readonly id: string;
  readonly name: string;
}

/**
 * "Medewerker zonder e-mail toevoegen": a secondary action next to the
 * invitation. Step 1 asks for name, code and sites; step 2 goes straight to
 * the kiosk PIN, because without it this person cannot clock in anywhere.
 */
export function StaffSheet({ sites, addAction, pinAction }: StaffSheetProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [employeeCode, setEmployeeCode] = useState("");
  const [siteIds, setSiteIds] = useState<string[]>([]);
  // As in InviteForm: most people are bedienden.
  const [statute, setStatute] = useState("bediende");
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Readonly<Record<string, string>>>({});
  const [created, setCreated] = useState<Created | null>(null);
  const [pinSaved, setPinSaved] = useState(false);

  function reset() {
    setDisplayName("");
    setEmployeeCode("");
    setSiteIds([]);
    setStatute("bediende");
    setErrorKey(null);
    setFieldErrors({});
    setCreated(null);
    setPinSaved(false);
  }

  function close() {
    setOpen(false);
    reset();
  }

  function toggleSite(id: string) {
    setSiteIds((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setErrorKey(null);
    setFieldErrors({});
    const call = await callAction(
      () =>
        addAction({
          displayName,
          siteIds,
          statute: statute as StaffFormInput["statute"],
          ...(employeeCode ? { employeeCode } : {}),
        }),
      "manageTeam.errorGeneric",
    );
    setSubmitting(false);
    if (!call.ok) {
      setErrorKey(call.errorKey);
      return;
    }
    const result = call.value;
    if (!result.ok || !result.employeeId) {
      setFieldErrors(result.fieldErrors ?? {});
      setErrorKey(
        result.errorKey ??
          (result.fieldErrors ? "manageTeam.fieldRequired" : "manageTeam.errorGeneric"),
      );
      return;
    }
    setCreated({ id: result.employeeId, name: displayName.trim() });
    router.refresh();
  }

  return (
    <>
      <NavBarButton
        aria-haspopup="dialog"
        onClick={() => {
          reset();
          setOpen(true);
        }}
      >
        {t("manageTeam.addStaffAction")}
      </NavBarButton>
      <EditPanel
        open={open}
        onClose={close}
        title={
          created
            ? t("manageTeam.staffPinHeading", { name: created.name })
            : t("manageTeam.staffHeading")
        }
        closeLabel={
          !created ? t("ui.cancel") : pinSaved ? t("ui.done") : t("common.close")
        }
        dirty={pinSaved ? false : undefined}
      >
        {/* Only mounted while open: a closed sheet must not add a second "Naam" field to the page. */}
        {!open ? null : created ? (
          <div className="flex flex-col gap-6">
            <p className="text-body">
              {t("manageTeam.staffPinIntro", { name: created.name })}
            </p>
            <PinForm
              id="staff-pin"
              variant="list"
              submitLabel={t("kiosk.managerPinSubmit")}
              savedMessage={t("kiosk.managerPinSaved")}
              action={async (input) => {
                const result = await pinAction(created.id, input);
                if (result.ok) setPinSaved(true);
                return result;
              }}
            />
            {pinSaved ? (
              <Button variant="secondary" wide onClick={close}>
                {t("ui.done")}
              </Button>
            ) : (
              <div className="flex flex-col items-center gap-1">
                <Button variant="plain" onClick={close}>
                  {t("manageTeam.staffPinLater")}
                </Button>
                <p className="text-center text-subhead text-ink-2">
                  {t("manageTeam.staffPinLaterHint", { name: created.name })}
                </p>
              </div>
            )}
          </div>
        ) : (
          <form
            onSubmit={(event) => void handleSubmit(event)}
            noValidate
            className="flex flex-col gap-6"
          >
            <p className="text-subhead text-ink-2">{t("manageTeam.staffIntro")}</p>
            {errorKey ? (
              <ErrorNotice errorKey={errorKey} onDismiss={() => setErrorKey(null)} />
            ) : null}

            <Field
              id="staff-name"
              label={t("manageTeam.nameLabel")}
              {...(fieldErrors["displayName"]
                ? { error: t("manageTeam.fieldRequired") }
                : {})}
            >
              <TextInput
                id="staff-name"
                value={displayName}
                maxLength={200}
                autoComplete="off"
                onChange={(event) => setDisplayName(event.target.value)}
                required
              />
            </Field>

            <Field id="staff-code" label={t("manageTeam.codeLabel")} optional>
              <TextInput
                id="staff-code"
                value={employeeCode}
                maxLength={64}
                autoComplete="off"
                onChange={(event) => setEmployeeCode(event.target.value)}
              />
            </Field>

            <StatuteSelect
              id="staff-statute"
              value={statute}
              onChange={setStatute}
              hint={t("manageTeam.statuteHint")}
              {...(fieldErrors["statute"]
                ? { error: t("manageTeam.errorStatuteInvalid") }
                : {})}
            />

            <SitePicker
              id="staff-site"
              sites={sites}
              selected={siteIds}
              onToggle={toggleSite}
              {...(fieldErrors["siteIds"]
                ? { error: t("manageTeam.errorSiteRequired") }
                : {})}
            />

            <Button type="submit" wide loading={submitting}>
              {t("manageTeam.staffSubmit")}
            </Button>
          </form>
        )}
      </EditPanel>
    </>
  );
}
