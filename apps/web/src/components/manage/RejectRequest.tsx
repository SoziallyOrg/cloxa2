"use client";

import { useId, useRef, useState } from "react";

import { t } from "@cloxa/i18n";

import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import { inputClassName } from "../ui/TextInput";
import { useRequestDecisions } from "./RequestDecisions";

export interface RejectRequestProps {
  size?: "md" | "sm";
  id: string;
  employeeName: string;
  /** Refuse with this reason. */
  onConfirm: (note: string) => void;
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
  onConfirm,
  size = "md",
}: RejectRequestProps) {
  const { stateOf, openReject, setDraft, cancelReject } = useRequestDecisions();
  const { draft, sending } = stateOf(id);
  const busy = sending !== undefined;
  const [missing, setMissing] = useState(false);
  const fieldId = useId();
  const triggerId = useId();
  const noteRef = useRef<HTMLTextAreaElement>(null);

  // Only "Annuleer" throws the typed reason away. Focus goes back to "Weigeren".
  const close = () => {
    cancelReject(id);
    setMissing(false);
    document.getElementById(triggerId)?.focus();
  };

  return (
    <>
      <Button
        id={triggerId}
        type="button"
        variant="secondary"
        size={size}
        wide
        disabled={busy}
        aria-expanded={draft !== undefined}
        onClick={() => {
          openReject(id);
          // After the field has rendered.
          requestAnimationFrame(() => noteRef.current?.focus());
        }}
      >
        {t("manageVragen.reject")}
      </Button>
      {draft !== undefined ? (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (busy) return;
            if (draft.trim() === "") {
              setMissing(true);
              return;
            }
            onConfirm(draft);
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
              readOnly={busy}
              value={draft}
              onChange={(event) => {
                setDraft(id, event.target.value);
                if (missing) setMissing(false);
              }}
              className={`${inputClassName} min-h-28 resize-none py-3`}
            />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant="secondary"
              size={size}
              wide
              disabled={busy}
              onClick={close}
            >
              {t("ui.cancel")}
            </Button>
            <Button
              type="submit"
              wide
              size={size}
              loading={sending === "rejected"}
              disabled={busy}
            >
              {t("manageVragen.rejectConfirm")}
            </Button>
          </div>
        </form>
      ) : null}
    </>
  );
}
