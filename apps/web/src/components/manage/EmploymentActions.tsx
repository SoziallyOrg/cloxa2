"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { KeyRound, MonitorSmartphone, UserCheck, UserX } from "lucide-react";

import { MAX_LAST_DAY_AGE_DAYS } from "@cloxa/db/limits";
import { brusselsDayKey } from "@cloxa/domain";
import { t, type CatalogKey } from "@cloxa/i18n";

import { callAction } from "@/lib/actions/call";
import { addDays } from "@/lib/corrections/days";
import type { PinActionResult } from "@/lib/kiosk/pin";
import type { ManageActionResult } from "@/lib/manage/errors";
import type { CopyLine } from "@/lib/manage/offboarding";

import { PinForm } from "../kiosk/PinForm";
import { ErrorNotice } from "../ui/ActionError";
import { Alert } from "../ui/Alert";
import { Button, buttonClassName } from "../ui/Button";
import { Field } from "../ui/Field";
import { Row, Section } from "../ui/List";
import { Modal } from "../ui/Modal";
import { Notice } from "../ui/Notice";
import { TextInput } from "../ui/TextInput";

type ActionResult = { readonly ok: boolean; readonly errorKey?: CatalogKey };

export interface PinSectionProps {
  employeeName: string;
  /** "Ingesteld" or "Nog niet ingesteld". */
  stateLabel: string;
  /** "Pincode ingesteld op 3 september 2026." or "Nog geen pincode.". */
  footer: string;
  action: (input: { pin: string; confirmation: string }) => Promise<PinActionResult>;
}

/** The kiosk PIN for staff without a login: a row, the form in a small dialog. */
export function PinSection({
  employeeName,
  stateLabel,
  footer,
  action,
}: PinSectionProps) {
  const [open, setOpen] = useState(false);
  // New key after every close: half-typed PINs never wait in the closed sheet.
  const [formKey, setFormKey] = useState(0);
  // "Klaar" only once this form is saved: before that, closing throws the PIN
  // away. Kept by its key: a late answer to a closed form says nothing about the next.
  const [savedKey, setSavedKey] = useState<number | null>(null);
  return (
    <>
      <Section footer={footer}>
        <Row
          icon={KeyRound}
          title={t("manageEmployee.pinRow")}
          value={stateLabel}
          action={t("ui.change")}
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        />
      </Section>
      <Modal
        open={open}
        onClose={() => {
          setOpen(false);
          setFormKey((key) => key + 1);
        }}
        title={t("manageEmployee.pinRow")}
        description={employeeName}
        closeLabel={savedKey === formKey ? t("ui.done") : t("ui.cancel")}
      >
        <PinForm
          key={formKey}
          id="employee-pin"
          variant="list"
          submitLabel={t("kiosk.managerPinSubmit")}
          savedMessage={t("kiosk.managerPinSaved")}
          action={async (input) => {
            const result = await action(input);
            if (result.ok) setSavedKey(formKey);
            return result;
          }}
        />
      </Modal>
    </>
  );
}

export interface SignOutSectionProps {
  employeeId: string;
  employeeName: string;
  action: (formData: FormData) => Promise<ManageActionResult>;
}

/** "Overal afmelden", for a lost phone: confirmed in an alert first. */
export function SignOutSection({
  employeeId,
  employeeName,
  action,
}: SignOutSectionProps) {
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState(false);
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);
  const [pending, startTransition] = useTransition();

  function signOut() {
    setErrorKey(null);
    setDone(false);
    startTransition(async () => {
      const formData = new FormData();
      formData.set("employeeId", employeeId);
      const call = await callAction(
        () => action(formData),
        "manageEmployee.signOutError",
      );
      const result = call.ok ? call.value : call;
      if (result.ok) setDone(true);
      else setErrorKey(result.errorKey);
    });
  }

  return (
    <>
      {errorKey ? (
        <ErrorNotice errorKey={errorKey} onDismiss={() => setErrorKey(null)} />
      ) : null}
      {done ? (
        <Notice tone="success" onDismiss={() => setDone(false)}>
          {t("manageEmployee.signOutDone", { name: employeeName })}
        </Notice>
      ) : null}
      <Section
        header={t("manageEmployee.accessHeading")}
        footer={t("manageTeam.signOutHint")}
      >
        <Row
          icon={MonitorSmartphone}
          title={t("manageTeam.signOutEverywhere")}
          aria-haspopup="dialog"
          aria-busy={pending || undefined}
          disabled={pending}
          onClick={() => setAsking(true)}
        />
      </Section>
      <Alert
        open={asking}
        onClose={() => setAsking(false)}
        title={t("manageTeam.signOutTitle", { name: employeeName })}
        message={t("manageTeam.signOutBody", { name: employeeName })}
        confirmLabel={t("manageTeam.signOutConfirmButton")}
        destructive
        onConfirm={signOut}
      />
    </>
  );
}

export interface OffboardSectionProps {
  employeeName: string;
  /** "{name} is in dienst." */
  footer: string;
  /** From `offboardConfirmLines`: what happens, in plain Dutch. */
  lines: readonly CopyLine[];
  /** `false` for the owner and oneself: the row is left out. */
  canOffboard: boolean;
  /**
   * Where the manager closes a forgotten shift (`correctionHref`), shown when the
   * database refuses because the person is still working. `null` when this
   * manager may not correct.
   */
  openShiftHref: string | null;
  /** `lastDay`: the last day in service, "YYYY-MM-DD". */
  action: (lastDay: string) => Promise<ActionResult>;
}

/**
 * "Uit dienst", at the bottom of the page. The row only opens a dialog that
 * explains what will happen; nothing changes until "Ja, zet uit dienst".
 */
export function OffboardSection({
  employeeName,
  footer,
  lines,
  canOffboard,
  openShiftHref,
  action,
}: OffboardSectionProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // Read when the dialog opens: a page left open overnight must not offer yesterday.
  const [today, setToday] = useState("");
  const [lastDay, setLastDay] = useState("");
  const [pending, startTransition] = useTransition();
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);

  function confirm() {
    setErrorKey(null);
    startTransition(async () => {
      const call = await callAction(
        () => action(lastDay),
        "manageEmployee.errorGeneric",
      );
      const result = call.ok ? call.value : call;
      if (!result.ok) {
        setErrorKey(result.errorKey ?? "manageEmployee.errorGeneric");
        return;
      }
      setOpen(false);
      router.refresh();
    });
  }

  if (!canOffboard) {
    return <p className="px-4 text-subhead text-ink-2">{footer}</p>;
  }

  return (
    <>
      <Section footer={footer}>
        <Row
          icon={UserX}
          tone="danger"
          title={t("manageEmployee.offboardButton")}
          aria-haspopup="dialog"
          onClick={() => {
            const now = brusselsDayKey(Date.now());
            setToday(now);
            setLastDay(now);
            setErrorKey(null);
            setOpen(true);
          }}
        />
      </Section>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t("manageEmployee.offboardConfirmTitle", { name: employeeName })}
        closeLabel={t("ui.cancel")}
      >
        <Field
          id="offboard-last-day"
          label={t("manageEmployee.offboardLastDayLabel")}
          hint={t("manageEmployee.offboardLastDayHint")}
        >
          <TextInput
            type="date"
            required
            value={lastDay}
            max={today}
            {...(today ? { min: addDays(today, -MAX_LAST_DAY_AGE_DAYS) } : {})}
            onChange={(event) => setLastDay(event.target.value)}
          />
        </Field>
        <div className="flex flex-col gap-3">
          <p className="text-body text-ink-2">
            {t("manageEmployee.offboardConfirmIntro")}
          </p>
          <ul className="flex list-disc flex-col gap-2 pl-5 text-body">
            {lines.map((line) => (
              <li key={line.key}>{t(line.key, line.values)}</li>
            ))}
          </ul>
        </div>
        {errorKey ? <ErrorNotice errorKey={errorKey} /> : null}
        {errorKey === "manageEmployee.errorOpenShift" && openShiftHref ? (
          <Link
            href={openShiftHref as Route}
            className={buttonClassName("secondary", "md", true)}
          >
            {t("manageEmployee.openShiftLink")}
          </Link>
        ) : null}
        <Button variant="danger" wide loading={pending} onClick={confirm}>
          {t("manageEmployee.offboardConfirm")}
        </Button>
      </Modal>
    </>
  );
}

export interface ReinstateSectionProps {
  employeeName: string;
  /** "Uit dienst sinds …", then the PIN note. */
  footer: React.ReactNode;
  /** Whether the person has a login that works again. */
  hasLogin: boolean;
  action: () => Promise<ActionResult>;
}

/** "Terug in dienst": an alert says what it does; the database refuses once anonymised. */
export function ReinstateSection({
  employeeName,
  footer,
  hasLogin,
  action,
}: ReinstateSectionProps) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [pending, startTransition] = useTransition();
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);

  function reinstate() {
    setErrorKey(null);
    startTransition(async () => {
      const call = await callAction(action, "manageEmployee.errorGeneric");
      const result = call.ok ? call.value : call;
      if (!result.ok) {
        setErrorKey(result.errorKey ?? "manageEmployee.errorGeneric");
        return;
      }
      router.refresh();
    });
  }

  return (
    <>
      {errorKey ? (
        <ErrorNotice errorKey={errorKey} onDismiss={() => setErrorKey(null)} />
      ) : null}
      <Section footer={footer}>
        <Row
          icon={UserCheck}
          title={t("manageEmployee.reinstateButton")}
          aria-haspopup="dialog"
          aria-busy={pending || undefined}
          disabled={pending}
          onClick={() => setAsking(true)}
        />
      </Section>
      <Alert
        open={asking}
        onClose={() => setAsking(false)}
        title={t("manageEmployee.reinstateTitle", { name: employeeName })}
        message={t(
          hasLogin
            ? "manageEmployee.reinstateBody"
            : "manageEmployee.reinstateBodyNoLogin",
          { name: employeeName },
        )}
        confirmLabel={t("manageEmployee.reinstateConfirm")}
        onConfirm={reinstate}
      />
    </>
  );
}
