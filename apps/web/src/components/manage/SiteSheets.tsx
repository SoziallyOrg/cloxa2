"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { t, type CatalogKey } from "@cloxa/i18n";

import type { SiteActionResult } from "@/app/manage/(beveiligd)/meer/locaties/actions";
import { callAction } from "@/lib/actions/call";

import { ErrorLine, ErrorNotice } from "../ui/ActionError";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { EditPanel } from "../ui/EditPanel";
import { Field } from "../ui/Field";
import { Row } from "../ui/List";
import { NavBarButton } from "../ui/NavBar";
import { TextInput } from "../ui/TextInput";

export interface NewSiteProps {
  action: (input: { name: string }) => Promise<SiteActionResult>;
}

/** "Nieuwe locatie" in the navigation bar: a name, and done. */
export function NewSite({ action }: NewSiteProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [pending, startTransition] = useTransition();
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setErrorKey(null);
    startTransition(async () => {
      const call = await callAction(() => action({ name }), "manageSites.errorGeneric");
      const result = call.ok ? call.value : call;
      if (!result.ok) {
        setErrorKey(result.errorKey ?? "manageSites.errorGeneric");
        return;
      }
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <>
      <NavBarButton
        strong
        aria-haspopup="dialog"
        onClick={() => {
          setName("");
          setErrorKey(null);
          setOpen(true);
        }}
      >
        {t("manageSites.newAction")}
      </NavBarButton>
      <EditPanel
        open={open}
        onClose={() => setOpen(false)}
        title={t("manageSites.newSheetTitle")}
        closeLabel={t("ui.cancel")}
      >
        <form onSubmit={submit} className="flex flex-col gap-6">
          {errorKey ? (
            <ErrorNotice errorKey={errorKey} onDismiss={() => setErrorKey(null)} />
          ) : null}
          <Field id="site-new-name" label={t("manageSites.nameLabel")}>
            <TextInput
              id="site-new-name"
              value={name}
              maxLength={200}
              required
              autoComplete="off"
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Button type="submit" wide loading={pending}>
            {t("manageSites.create")}
          </Button>
        </form>
      </EditPanel>
    </>
  );
}

export interface SiteRowProps {
  siteId: string;
  name: string;
  active: boolean;
  action: (input: {
    siteId: string;
    name: string;
    active: boolean;
  }) => Promise<SiteActionResult>;
}

/**
 * One location: a row that opens a sheet to rename it and to (de)activate it.
 * Deactivating asks once more in an alert, because nobody can clock there after.
 */
export function SiteRow({ siteId, name, active, action }: SiteRowProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // The alert opens only once the panel has closed: never one surface on another.
  const confirmAfterClose = useRef(false);
  const [draft, setDraft] = useState(name);
  const [pending, startTransition] = useTransition();
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);
  // A refused deactivation has no panel left to speak from: it shows at the row.
  const [rowErrorKey, setRowErrorKey] = useState<CatalogKey | null>(null);

  function run(
    next: { name: string; active: boolean },
    showError: (key: CatalogKey) => void = setErrorKey,
  ) {
    setErrorKey(null);
    setRowErrorKey(null);
    startTransition(async () => {
      const call = await callAction(
        () => action({ siteId, ...next }),
        "manageSites.errorGeneric",
      );
      const result = call.ok ? call.value : call;
      if (!result.ok) {
        showError(result.errorKey ?? "manageSites.errorGeneric");
        return;
      }
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <>
      <Row
        title={name}
        subtitle={active ? undefined : t("manageSites.inactiveHint")}
        value={active ? t("manageSites.statusActive") : t("manageSites.statusInactive")}
        action={t("ui.change")}
        aria-haspopup="dialog"
        onClick={() => {
          setDraft(name);
          setErrorKey(null);
          setOpen(true);
        }}
      />
      {rowErrorKey ? (
        // No line between the row and its own message.
        <li className="border-t-0! px-2 pb-3">
          <ErrorLine errorKey={rowErrorKey} />
        </li>
      ) : null}
      {/* The dialogs sit in a presentational item: a <ul> only holds <li>s. */}
      <li role="presentation" className="contents">
        <EditPanel
          open={open}
          onClose={() => {
            setOpen(false);
            if (confirmAfterClose.current) {
              confirmAfterClose.current = false;
              setConfirming(true);
            }
          }}
          title={t("manageSites.editTitle")}
          description={name}
          closeLabel={t("ui.cancel")}
        >
          <div className="flex flex-col gap-6">
            {errorKey ? (
              <ErrorNotice errorKey={errorKey} onDismiss={() => setErrorKey(null)} />
            ) : null}
            <form
              onSubmit={(event) => {
                event.preventDefault();
                run({ name: draft, active });
              }}
              className="flex flex-col gap-6"
            >
              <Field id={`site-name-${siteId}`} label={t("manageSites.nameLabel")}>
                <TextInput
                  id={`site-name-${siteId}`}
                  value={draft}
                  maxLength={200}
                  required
                  autoComplete="off"
                  onChange={(event) => setDraft(event.target.value)}
                />
              </Field>
              <Button type="submit" wide loading={pending}>
                {t("manageSites.save")}
              </Button>
            </form>
            {active ? (
              <Button
                variant="secondary"
                wide
                disabled={pending}
                onClick={() => {
                  confirmAfterClose.current = true;
                  setOpen(false);
                }}
              >
                {t("manageSites.deactivate")}
              </Button>
            ) : (
              <Button
                variant="secondary"
                wide
                disabled={pending}
                onClick={() => run({ name, active: true })}
              >
                {t("manageSites.activate")}
              </Button>
            )}
          </div>
        </EditPanel>
        <Alert
          open={confirming}
          onClose={() => setConfirming(false)}
          title={t("manageSites.deactivateTitle", { name })}
          message={t("manageSites.deactivateBody")}
          confirmLabel={t("manageSites.deactivateConfirm")}
          destructive
          onConfirm={() => run({ name, active: false }, setRowErrorKey)}
        />
      </li>
    </>
  );
}
