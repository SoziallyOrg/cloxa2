"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { UserRoundCog } from "lucide-react";

import type { AssignableRole } from "@cloxa/db";
import { t, type CatalogKey } from "@cloxa/i18n";

import type { EditEmployeeResult } from "@/app/manage/(beveiligd)/medewerker/[id]/actions";
import { callAction } from "@/lib/actions/call";
import { roleChangeNotes } from "@/lib/manage/member-role";

import { ErrorNotice } from "../ui/ActionError";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import { Row } from "../ui/List";
import { Notice } from "../ui/Notice";
import { EditPanel } from "../ui/EditPanel";
import { inputClassName } from "../ui/TextInput";

export interface RoleSheetProps {
  employeeName: string;
  /** The stored role and its label for the row. */
  current: string;
  currentLabel: string;
  /** What this viewer may give this person (the database checks it again). */
  choices: readonly { readonly value: AssignableRole; readonly label: string }[];
  /** The page binds the employee id. */
  action: (input: { role: AssignableRole }) => Promise<EditEmployeeResult>;
}

/**
 * "Rol wijzigen": one choice in a panel. The notes under it say what the
 * chosen role changes (sites, rights, extra login code); the button is the
 * confirmation. Only owners and admins get this (ADR 014).
 */
export function RoleSheet({
  employeeName,
  current,
  currentLabel,
  choices,
  action,
}: RoleSheetProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<string>(current);
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);

  function openSheet() {
    setRole(current);
    setErrorKey(null);
    setOpen(true);
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (role === current) {
      setOpen(false);
      return;
    }
    setSubmitting(true);
    setErrorKey(null);
    const call = await callAction(
      () => action({ role: role as AssignableRole }),
      "manageTeam.errorGeneric",
    );
    setSubmitting(false);
    if (!call.ok) {
      setErrorKey(call.errorKey);
      return;
    }
    if (!call.value.ok) {
      setErrorKey(call.value.errorKey ?? "manageTeam.errorGeneric");
      return;
    }
    setOpen(false);
    router.refresh();
  }

  const notes = roleChangeNotes(current, role);

  return (
    <>
      <Row
        icon={UserRoundCog}
        title={t("manageEmployee.roleRow")}
        value={currentLabel}
        action={t("ui.change")}
        aria-haspopup="dialog"
        onClick={openSheet}
      />
      <EditPanel
        open={open}
        onClose={() => setOpen(false)}
        title={t("manageEmployee.roleTitle")}
        description={employeeName}
        closeLabel={t("ui.cancel")}
      >
        {open ? (
          <form
            onSubmit={(event) => void handleSubmit(event)}
            noValidate
            className="flex flex-col gap-6"
          >
            {errorKey ? (
              <ErrorNotice errorKey={errorKey} onDismiss={() => setErrorKey(null)} />
            ) : null}
            <Field id="edit-role" label={t("manageEmployee.roleChoiceLabel")}>
              <select
                id="edit-role"
                className={inputClassName}
                value={role}
                onChange={(event) => setRole(event.target.value)}
              >
                {choices.map((choice) => (
                  <option key={choice.value} value={choice.value}>
                    {choice.label}
                  </option>
                ))}
              </select>
            </Field>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-card bg-card p-4 shadow-card">
              <dt className="text-subhead text-ink-2">{t("manageEmployee.roleNow")}</dt>
              <dd className="text-body font-semibold">{currentLabel}</dd>
              <dt className="text-subhead text-ink-2">
                {t("manageEmployee.roleAfter")}
              </dt>
              <dd className="text-body font-semibold">
                {choices.find((choice) => choice.value === role)?.label ?? currentLabel}
              </dd>
            </dl>
            {notes.length > 0 ? (
              <Notice tone="info" autoFocus={false}>
                {notes.map((key) => t(key)).join(" ")}
              </Notice>
            ) : null}
            <Button type="submit" wide loading={submitting} disabled={role === current}>
              {t("manageEmployee.roleSubmit")}
            </Button>
          </form>
        ) : null}
      </EditPanel>
    </>
  );
}
