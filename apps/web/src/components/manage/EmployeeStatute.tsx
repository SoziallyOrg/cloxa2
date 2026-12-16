"use client";

import { useEffect, useRef, useState } from "react";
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
 * "Statuut wijzigen": one action, edited inline right under its row (no
 * overlay for one choice). The note under the choice says it applies to the
 * whole record (ADR 013); the button is the confirmation.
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
  const wrapper = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);

  // Focus follows the editor: into it when it opens, back to the row when it closes.
  useEffect(() => {
    if (open) {
      wrapper.current?.querySelector<HTMLElement>("form select, form input")?.focus();
    } else if (wasOpen.current) {
      wrapper.current?.querySelector<HTMLElement>("button")?.focus();
    }
    wasOpen.current = open;
  }, [open]);

  function openEditor() {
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
    <div ref={wrapper} className="flex flex-col gap-3">
      <Section>
        <Row
          icon={Briefcase}
          title={t("manageEmployee.statuteRow")}
          value={currentLabel}
          action={t("ui.change")}
          aria-expanded={open}
          onClick={openEditor}
        />
      </Section>
      {open ? (
        <form
          onSubmit={(event) => void handleSubmit(event)}
          noValidate
          className="flex flex-col gap-4 rounded-card bg-card p-4 shadow-card"
        >
          <h3 className="text-headline">{t("manageEmployee.statuteTitle")}</h3>
          <p className="text-body text-ink-2">{employeeName}</p>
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
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {t("ui.cancel")}
            </Button>
            <Button type="submit" loading={submitting}>
              {t("manageEmployee.statuteSubmit")}
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
