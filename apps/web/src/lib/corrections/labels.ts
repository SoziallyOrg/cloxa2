/** The correction wizard's words for what is wrong and for each kind of moment. */
import { t, type CatalogKey } from "@cloxa/i18n";

import type { CorrectionAddChoice, CorrectionKind } from "./form";

export const CORRECTION_KINDS: readonly CorrectionKind[] = ["add", "adjust", "remove"];

/** First person for an employee ("Ik vergat te klokken"), neutral for a manager. */
export const KIND_KEYS: Record<
  "employee" | "manager",
  Record<CorrectionKind, CatalogKey>
> = {
  employee: {
    add: "correctionForm.kindAdd",
    adjust: "correctionForm.kindAdjust",
    remove: "correctionForm.kindRemove",
  },
  manager: {
    add: "manageCorrection.kindAdd",
    adjust: "manageCorrection.kindAdjust",
    remove: "manageCorrection.kindRemove",
  },
};

const EVENT_TYPE_KEYS: Record<CorrectionAddChoice, CatalogKey> = {
  clock_in: "correctionForm.eventTypeClockIn",
  clock_out: "correctionForm.eventTypeClockOut",
  break_start: "correctionForm.eventTypeBreakStart",
  break_end: "correctionForm.eventTypeBreakEnd",
  break_pair: "correctionForm.eventTypeBreakPair",
  shift_pair: "correctionForm.eventTypeShiftPair",
};

export const ADD_CHOICES = Object.keys(EVENT_TYPE_KEYS) as CorrectionAddChoice[];

export const eventLabel = (type: CorrectionAddChoice): string =>
  t(EVENT_TYPE_KEYS[type]);
