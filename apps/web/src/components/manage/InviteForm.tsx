"use client";

import { useState } from "react";

import { t, type CatalogKey } from "@cloxa/i18n";

import { callAction } from "@/lib/actions/call";
import type { InviteFormInput } from "@/lib/manage/invite-form";

import { ErrorNotice } from "../ui/ActionError";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import { inputClassName, TextInput } from "../ui/TextInput";
import { SitePicker } from "./SitePicker";

export interface InviteFormSite {
  readonly id: string;
  readonly name: string;
}

export interface InviteFormResult {
  readonly ok: boolean;
  readonly errorKey?: string;
  readonly fieldErrors?: Readonly<Record<string, string>>;
}

export interface InviteFormProps {
  sites: readonly InviteFormSite[];
  canInvitePrivilegedRoles: boolean;
  /** Only the owner may also pick admin (ADR 014). */
  canInviteAdmins: boolean;
  action: (input: InviteFormInput) => Promise<InviteFormResult>;
  /** After a sent invitation (the sheet closes and the list shows it). */
  onSent: () => void;
}

const STATUTE_OPTIONS: readonly { value: string; labelKey: string }[] = [
  { value: "bediende", labelKey: "manageTeam.statuteBediende" },
  { value: "arbeider", labelKey: "manageTeam.statuteArbeider" },
  { value: "student", labelKey: "manageTeam.statuteStudent" },
  { value: "flexi", labelKey: "manageTeam.statuteFlexi" },
  { value: "interim", labelKey: "manageTeam.statuteInterim" },
  { value: "other", labelKey: "manageTeam.statuteOther" },
];

export function InviteForm({
  sites,
  canInvitePrivilegedRoles,
  canInviteAdmins,
  action,
  onSent,
}: InviteFormProps) {
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [employeeCode, setEmployeeCode] = useState("");
  const [statute, setStatute] = useState("bediende");
  const [role, setRole] = useState("employee");
  // One site: nothing to choose, so it is ticked from the start.
  const initialSiteIds = () => (sites.length === 1 ? [sites[0]!.id] : []);
  const [siteIds, setSiteIds] = useState<string[]>(initialSiteIds);
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Readonly<Record<string, string>>>({});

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
    const input: InviteFormInput = {
      displayName,
      email,
      statute: statute as InviteFormInput["statute"],
      role: role as InviteFormInput["role"],
      siteIds,
      ...(employeeCode ? { employeeCode } : {}),
    };
    const call = await callAction(() => action(input), "manageTeam.errorGeneric");
    setSubmitting(false);
    if (!call.ok) {
      setErrorKey(call.errorKey);
      return;
    }
    const result = call.value;
    if (!result.ok) {
      setFieldErrors(result.fieldErrors ?? {});
      setErrorKey(
        result.errorKey ?? (result.fieldErrors ? "manageTeam.fieldRequired" : null),
      );
      return;
    }
    setDisplayName("");
    setEmail("");
    setEmployeeCode("");
    setStatute("bediende");
    setRole("employee");
    setSiteIds(initialSiteIds());
    onSent();
  }

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      className="flex flex-col gap-6"
    >
      {errorKey ? (
        <ErrorNotice
          errorKey={errorKey as CatalogKey}
          onDismiss={() => setErrorKey(null)}
        />
      ) : null}

      <Field
        id="invite-name"
        label={t("manageTeam.nameLabel")}
        {...(fieldErrors["displayName"]
          ? { error: t("manageTeam.fieldRequired") }
          : {})}
      >
        <TextInput
          id="invite-name"
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
          required
        />
      </Field>

      <Field
        id="invite-email"
        label={t("manageTeam.emailLabel")}
        {...(fieldErrors["email"]
          ? {
              error: t(
                email.trim() ? "login.emailInvalid" : "manageTeam.fieldRequired",
              ),
            }
          : {})}
      >
        <TextInput
          id="invite-email"
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
        />
      </Field>

      <Field id="invite-code" label={t("manageTeam.codeLabel")} optional>
        <TextInput
          id="invite-code"
          value={employeeCode}
          onChange={(event) => setEmployeeCode(event.target.value)}
        />
      </Field>

      <Field id="invite-statute" label={t("manageTeam.statuteLabel")}>
        <select
          id="invite-statute"
          className={inputClassName}
          value={statute}
          onChange={(event) => setStatute(event.target.value)}
        >
          {STATUTE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {t(option.labelKey as Parameters<typeof t>[0])}
            </option>
          ))}
        </select>
      </Field>

      {canInvitePrivilegedRoles ? (
        <Field
          id="invite-role"
          label={t("manageTeam.roleLabel")}
          hint={t("manageTeam.roleHint")}
        >
          <select
            id="invite-role"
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

      <SitePicker
        id="invite-site"
        sites={sites}
        selected={siteIds}
        onToggle={toggleSite}
        {...(fieldErrors["siteIds"]
          ? { error: t("manageTeam.errorSiteRequired") }
          : {})}
      />

      <Button type="submit" wide loading={submitting}>
        {t("manageTeam.submit")}
      </Button>
    </form>
  );
}
