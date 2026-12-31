"use client";

import { t } from "@cloxa/i18n";

import type { ManageActionResult } from "@/lib/manage/errors";

import { ErrorNotice } from "../ui/ActionError";
import { Button } from "../ui/Button";
import { RejectRequest } from "./RejectRequest";
import { useRequestDecisions } from "./RequestDecisions";

export type ApproveAction = (id: string) => Promise<ManageActionResult>;
export type RejectAction = (id: string, note: string) => Promise<ManageActionResult>;

export interface DecisionButtonsProps {
  readonly id: string;
  readonly employeeName: string;
  readonly dayLabel: string;
  readonly size: "md" | "sm";
  readonly approveAction: ApproveAction;
  readonly rejectAction: RejectAction;
}

/**
 * Goedkeuren is one tap, Weigeren asks for a note first. A refusal or a lost
 * connection is said right here, above the buttons, and nothing else moves.
 */
export function DecisionButtons({
  id,
  employeeName,
  dayLabel,
  size,
  approveAction,
  rejectAction,
}: DecisionButtonsProps) {
  const { stateOf, decide } = useRequestDecisions();
  const { errorKey, quiet, sending } = stateOf(id);
  const subject = { id, name: employeeName, day: dayLabel };

  return (
    <>
      {errorKey ? <ErrorNotice errorKey={errorKey} autoFocus={!quiet} /> : null}
      <div data-decision={id} className="grid grid-cols-2 gap-2">
        <Button
          type="button"
          wide
          size={size}
          loading={sending === "approved"}
          disabled={sending !== undefined}
          onClick={() => decide(subject, "approved", () => approveAction(id))}
        >
          {t("manageVragen.approve")}
        </Button>
        <RejectRequest
          id={id}
          employeeName={employeeName}
          size={size}
          onConfirm={(note) =>
            decide(subject, "rejected", () => rejectAction(id, note))
          }
        />
      </div>
    </>
  );
}
