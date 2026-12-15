"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Briefcase } from "lucide-react";

import { t, type CatalogKey } from "@cloxa/i18n";

import type { EditEmployeeResult } from "@/app/manage/(beveiligd)/medewerker/[id]/actions";
import { callAction } from "@/lib/actions/call";
import type { StatuteFormInput } from "@/lib/manage/people-form";

import { ErrorNotice } from "../ui/ActionError";
import { Button } from "../ui/Button";
import { Row, Section } from "../ui/List";
import { Notice } from "../ui/Notice";
import { Sheet } from "../ui/Sheet";
import { StatuteSelect } from "./StatuteSelect";

export interface EmployeeStatuteProps {
  employeeName: string;
  /** The stored statute (a known value) and its label for the row. */
  current: string;
  currentLabel: string;
  /** The page binds the employee id. */
  action: (input: StatuteFormInput) => Promise<EditEmployeeResult>;
}

/**
 * "Statuut wijzigen": one action in a sheet. The note under the choice says it
 * applies to the whole record (ADR 013); the button is the confirmation.
 */
export function EmployeeStatute({
  employeeName,
  current,
  currentLabel,
  action,
}: EmployeeStatuteProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [statute, setStatute] = useState(current);
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);
  const [statuteError, setStatuteError] = useState(false);

  function openSheet() {
    setStatute(current);
    setErrorKey(null);
    setStatuteError(false);
    setOpen(true);
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setErrorKey(null);
    setStatuteError(false);
    const call = await callAction(
      () => action({ statute: statute as StatuteFormInput["statute"] }),
      "manageTeam.errorGeneric",
    );
    setSubmitting(false);
    if (!call.ok) {
      setErrorKey(call.errorKey);
      return;
    }
    if (!call.value.ok) {
      if (call.value.fieldErrors?.["statute"]) {
        setStatuteError(true);
        return;
      }
      setErrorKey(call.value.errorKey ?? "manageTeam.errorGeneric");
      return;
    }
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <Section>
        <Row
          icon={Briefcase}
          title={t("manageEmployee.statuteRow")}
          value={currentLabel}
          action={t("ui.change")}
          aria-haspopup="dialog"
          onClick={openSheet}
        />
      </Section>
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={t("manageEmployee.statuteTitle")}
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
            <StatuteSelect
              id="edit-statute"
              value={statute}
              onChange={setStatute}
              {...(statuteError ? { error: t("manageTeam.errorStatuteInvalid") } : {})}
            />
            <Notice tone="info" autoFocus={false}>
              {t("manageEmployee.statuteWarning")} {t("manageEmployee.statuteKept")}
            </Notice>
            <Button type="submit" wide loading={submitting}>
              {t("manageEmployee.statuteSubmit")}
            </Button>
          </form>
        ) : null}
      </Sheet>
    </>
  );
}
