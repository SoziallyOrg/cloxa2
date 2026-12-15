"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { PencilLine } from "lucide-react";

import { t, type CatalogKey } from "@cloxa/i18n";

import type { EditEmployeeResult } from "@/app/manage/(beveiligd)/medewerker/[id]/actions";
import { callAction } from "@/lib/actions/call";
import type { PersonFormInput } from "@/lib/manage/people-form";

import { ErrorNotice } from "../ui/ActionError";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import { Row, Section } from "../ui/List";
import { Sheet } from "../ui/Sheet";
import { TextInput } from "../ui/TextInput";
import { SitePicker, type SitePickerSite } from "./SitePicker";

export interface EmployeeEditProps {
  employeeName: string;
  initial: {
    readonly displayName: string;
    readonly employeeCode: string;
    readonly siteIds: readonly string[];
  };
  /** The sites this viewer may put the person on (managers: the sites they manage). */
  sites: readonly SitePickerSite[];
  /** The page binds the employee id. */
  action: (input: PersonFormInput) => Promise<EditEmployeeResult>;
}

/** "Gegevens wijzigen": name, code and sites of one person, in a sheet. */
export function EmployeeEdit({
  employeeName,
  initial,
  sites,
  action,
}: EmployeeEditProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [displayName, setDisplayName] = useState(initial.displayName);
  const [employeeCode, setEmployeeCode] = useState(initial.employeeCode);
  const [siteIds, setSiteIds] = useState<string[]>([...initial.siteIds]);
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Readonly<Record<string, string>>>({});

  function openSheet() {
    // Always start from what is stored, not from an abandoned edit.
    setDisplayName(initial.displayName);
    setEmployeeCode(initial.employeeCode);
    setSiteIds([...initial.siteIds]);
    setErrorKey(null);
    setFieldErrors({});
    setOpen(true);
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
        action({
          displayName,
          siteIds,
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
    if (!result.ok) {
      setFieldErrors(result.fieldErrors ?? {});
      setErrorKey(
        result.errorKey ??
          (result.fieldErrors ? "manageTeam.fieldRequired" : "manageTeam.errorGeneric"),
      );
      return;
    }
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <Section>
        <Row
          icon={PencilLine}
          title={t("manageEmployee.editRow")}
          action={t("ui.change")}
          aria-haspopup="dialog"
          onClick={openSheet}
        />
      </Section>
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={t("manageEmployee.editTitle")}
        description={employeeName}
        detent="large"
        closeLabel={t("ui.cancel")}
      >
        {/* Only mounted while open: a closed sheet adds no fields to the page. */}
        {open ? (
          <form
            onSubmit={(event) => void handleSubmit(event)}
            noValidate
            className="flex flex-col gap-6"
          >
            {errorKey ? (
              <ErrorNotice errorKey={errorKey} onDismiss={() => setErrorKey(null)} />
            ) : null}

            <Field
              id="edit-name"
              label={t("manageTeam.nameLabel")}
              {...(fieldErrors["displayName"]
                ? { error: t("manageTeam.fieldRequired") }
                : {})}
            >
              <TextInput
                id="edit-name"
                value={displayName}
                maxLength={200}
                autoComplete="off"
                onChange={(event) => setDisplayName(event.target.value)}
                required
              />
            </Field>

            <Field id="edit-code" label={t("manageTeam.codeLabel")} optional>
              <TextInput
                id="edit-code"
                value={employeeCode}
                maxLength={64}
                autoComplete="off"
                onChange={(event) => setEmployeeCode(event.target.value)}
              />
            </Field>

            <SitePicker
              id="edit-site"
              sites={sites}
              selected={siteIds}
              onToggle={toggleSite}
              hint={t("manageEmployee.editSitesHint")}
              {...(fieldErrors["siteIds"]
                ? { error: t("manageTeam.errorSiteRequired") }
                : {})}
            />

            <Button type="submit" wide loading={submitting}>
              {t("manageEmployee.editSubmit")}
            </Button>
          </form>
        ) : null}
      </Sheet>
    </>
  );
}
