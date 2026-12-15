"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { MapPin } from "lucide-react";

import { t, type CatalogKey } from "@cloxa/i18n";

import type { EditEmployeeResult } from "@/app/manage/(beveiligd)/medewerker/[id]/actions";
import { callAction } from "@/lib/actions/call";
import type { ManagerSitesFormInput } from "@/lib/manage/people-form";

import { ErrorNotice } from "../ui/ActionError";
import { Button } from "../ui/Button";
import { Row } from "../ui/List";
import { EditPanel } from "../ui/EditPanel";
import { SitePicker, type SitePickerSite } from "./SitePicker";

export interface ManagedSitesSheetProps {
  employeeName: string;
  /** All active sites of the organization (owner/admin see them all). */
  sites: readonly SitePickerSite[];
  /** The sites this manager manages now. */
  initialSiteIds: readonly string[];
  /** Their names for the row, already joined. */
  currentLabel: string;
  /** The page binds the employee id. */
  action: (input: ManagerSitesFormInput) => Promise<EditEmployeeResult>;
}

/** "Beheert locaties": the sites a manager manages, at least one. Owner/admin only. */
export function ManagedSitesSheet({
  employeeName,
  sites,
  initialSiteIds,
  currentLabel,
  action,
}: ManagedSitesSheetProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [siteIds, setSiteIds] = useState<string[]>([...initialSiteIds]);
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);
  const [siteError, setSiteError] = useState(false);

  function openSheet() {
    // Always start from what is stored, not from an abandoned edit.
    setSiteIds([...initialSiteIds]);
    setErrorKey(null);
    setSiteError(false);
    setOpen(true);
  }

  function toggleSite(id: string) {
    setSiteIds((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setErrorKey(null);
    setSiteError(false);
    if (siteIds.length === 0) {
      setSiteError(true);
      return;
    }
    setSubmitting(true);
    const call = await callAction(() => action({ siteIds }), "manageTeam.errorGeneric");
    setSubmitting(false);
    if (!call.ok) {
      setErrorKey(call.errorKey);
      return;
    }
    if (!call.value.ok) {
      if (call.value.fieldErrors?.["siteIds"]) {
        setSiteError(true);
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
      <Row
        icon={MapPin}
        title={t("manageEmployee.managedSitesRow")}
        value={currentLabel}
        action={t("ui.change")}
        aria-haspopup="dialog"
        onClick={openSheet}
      />
      <EditPanel
        open={open}
        onClose={() => setOpen(false)}
        title={t("manageEmployee.managedSitesTitle")}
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
            <SitePicker
              id="managed-sites"
              sites={sites}
              selected={siteIds}
              onToggle={toggleSite}
              hint={t("manageEmployee.managedSitesHint")}
              {...(siteError ? { error: t("manageTeam.errorSiteRequired") } : {})}
            />
            <Button type="submit" wide loading={submitting}>
              {t("manageEmployee.managedSitesSubmit")}
            </Button>
          </form>
        ) : null}
      </EditPanel>
    </>
  );
}
