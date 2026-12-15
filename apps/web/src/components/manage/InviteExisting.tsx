"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Mail } from "lucide-react";

import { t, type CatalogKey } from "@cloxa/i18n";

import type { EditEmployeeResult } from "@/app/manage/(beveiligd)/medewerker/[id]/actions";
import { callAction } from "@/lib/actions/call";
import type { InviteExistingFormInput } from "@/lib/manage/invite-form";

import { ErrorNotice } from "../ui/ActionError";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import { Row, Section } from "../ui/List";
import { EditPanel } from "../ui/EditPanel";
import { inputClassName, TextInput } from "../ui/TextInput";

export interface InviteExistingProps {
  employeeName: string;
  /** Owners and admins may also pick manager or admin; the database checks it again. */
  canInvitePrivilegedRoles: boolean;
  /** Only the owner may also pick admin (ADR 014). */
  canInviteAdmins: boolean;
  /** The page binds the employee id. */
  action: (input: InviteExistingFormInput) => Promise<EditEmployeeResult>;
}

/**
 * "Uitnodigen voor de app" on the person page, for someone who only clocks on the
 * kiosk: one e-mail field (and a role for owners and admins). The person keeps the
 * same record, hours and PIN; nothing else is asked.
 */
export function InviteExisting({
  employeeName,
  canInvitePrivilegedRoles,
  canInviteAdmins,
  action,
}: InviteExistingProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("employee");
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);
  const [emailError, setEmailError] = useState(false);

  function openSheet() {
    setEmail("");
    setRole("employee");
    setErrorKey(null);
    setEmailError(false);
    setOpen(true);
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setErrorKey(null);
    setEmailError(false);
    const call = await callAction(
      () => action({ email, role: role as InviteExistingFormInput["role"] }),
      "manageTeam.errorGeneric",
    );
    setSubmitting(false);
    if (!call.ok) {
      setErrorKey(call.errorKey);
      return;
    }
    if (!call.value.ok) {
      if (call.value.fieldErrors?.["email"]) {
        setEmailError(true);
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
          icon={Mail}
          title={t("manageEmployee.inviteRow")}
          chevron
          aria-haspopup="dialog"
          onClick={openSheet}
        />
      </Section>
      <EditPanel
        open={open}
        onClose={() => {
          setOpen(false);
          setEmail("");
          setRole("employee");
          setErrorKey(null);
          setEmailError(false);
        }}
        title={t("manageEmployee.inviteTitle")}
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
            <p className="text-body text-ink-2">
              {t("manageEmployee.inviteIntro", { name: employeeName })}
            </p>
            <Field
              id="invite-existing-email"
              label={t("manageEmployee.inviteEmailLabel", { name: employeeName })}
              {...(emailError
                ? {
                    error: t(
                      email.trim() ? "login.emailInvalid" : "manageTeam.fieldRequired",
                    ),
                  }
                : {})}
            >
              <TextInput
                id="invite-existing-email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </Field>
            {canInvitePrivilegedRoles ? (
              <Field
                id="invite-existing-role"
                label={t("manageEmployee.inviteRoleLabel")}
                hint={t("manageTeam.roleHint")}
              >
                <select
                  id="invite-existing-role"
                  className={inputClassName}
                  value={role}
                  onChange={(event) => setRole(event.target.value)}
                >
                  <option value="employee">{t("manageTeam.roleEmployee")}</option>
                  <option value="manager">{t("manageTeam.roleManager")}</option>
                  {canInviteAdmins ? (
                    <option value="admin">{t("manageTeam.roleAdmin")}</option>
                  ) : null}
                </select>
              </Field>
            ) : null}
            <Button type="submit" wide loading={submitting}>
              {t("manageEmployee.inviteSubmit")}
            </Button>
          </form>
        ) : null}
      </EditPanel>
    </>
  );
}
