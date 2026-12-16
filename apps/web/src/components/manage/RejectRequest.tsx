"use client";

import { useId, useRef, useState } from "react";

import { t } from "@cloxa/i18n";

import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import { SubmitButton } from "../ui/SubmitButton";
import { inputClassName } from "../ui/TextInput";

export interface RejectRequestProps {
  size?: "md" | "sm";
  id: string;
  employeeName: string;
  action: (formData: FormData) => Promise<void>;
  returnTo?: "vandaag" | "aanvragen";
  /** Starting text for the note (only for the request that just failed as outdated). */
  defaultNote?: string;
}

const NOTE_MAX = 280;

/**
 * "Weigeren" never happens in one tap: the reason the employee will read is
 * asked right here, in the request card or panel, so the comparison being
 * discussed stays in view (no second overlay). The note is required, here
 * and in the action. Renders into the card's two-column button grid.
 */
export function RejectRequest({
  id,
  employeeName,
  action,
  returnTo = "aanvragen",
  size = "md",
  defaultNote = "",
}: RejectRequestProps) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState(defaultNote);
  const [missing, setMissing] = useState(false);
  const fieldId = useId();
  const triggerId = useId();
  const noteRef = useRef<HTMLTextAreaElement>(null);

  // A cancelled note must never be offered again, least of all for another
  // person's request. Focus goes back to "Weigeren".
  const close = () => {
    setOpen(false);
    setNote("");
    setMissing(false);
    document.getElementById(triggerId)?.focus();
  };

  return (
    <>
      <Button
        id={triggerId}
        variant="secondary"
        size={size}
        wide
        aria-expanded={open}
        onClick={() => {
          setOpen(true);
          // After the field has rendered.
          requestAnimationFrame(() => noteRef.current?.focus());
        }}
      >
        {t("manageVragen.reject")}
      </Button>
      {open ? (
        <form
          action={action}
          noValidate
          onSubmit={(event) => {
            if (note.trim() === "") {
              event.preventDefault();
              setMissing(true);
            }
          }}
          aria-labelledby={`${fieldId}-title`}
          className="col-span-2 flex flex-col gap-4 rounded-card bg-paper p-4"
        >
          <div className="flex flex-col gap-1">
            <h3 id={`${fieldId}-title`} className="text-headline break-words">
              {t("manageVragen.rejectTitle", { name: employeeName })}
            </h3>
            <p className="text-body text-ink-2">
              {t("manageVragen.rejectBody", { name: employeeName })}
            </p>
          </div>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="returnTo" value={returnTo} />
          <Field
            id={fieldId}
            label={t("manageVragen.rejectNoteLabel")}
            hint={t("manageVragen.rejectNoteHint")}
            {...(missing ? { error: t("manageVragen.rejectNoteRequired") } : {})}
          >
            <textarea
              ref={noteRef}
              name="note"
              rows={3}
              maxLength={NOTE_MAX}
              required
              value={note}
              onChange={(event) => {
                setNote(event.target.value);
                if (missing) setMissing(false);
              }}
              className={`${inputClassName} min-h-28 resize-none py-3`}
            />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" size={size} wide onClick={close}>
              {t("ui.cancel")}
            </Button>
            <SubmitButton wide size={size}>
              {t("manageVragen.rejectConfirm")}
            </SubmitButton>
          </div>
        </form>
      ) : null}
    </>
  );
}
