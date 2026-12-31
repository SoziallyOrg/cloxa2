/**
 * What the correction wizard has so far, in words: the facts of its summary and the
 * "was / wordt" the other side will decide on. Pure.
 */
import { formatBrusselsTime, t, type CatalogKey } from "@cloxa/i18n";

import {
  addInstants,
  addSummaryKey,
  adjustedInstant,
  chosenRemoval,
  describeInstant,
  describeMoment,
  describeSpan,
  isPairChoice,
  lateBreakEnd,
  lateBreakOf,
  type CorrectionFormState,
  type CorrectionTargetOption,
} from "./form";
import { eventLabel, KIND_KEYS, REMOVE_KEYS, REMOVED_KEYS } from "./labels";

export interface CorrectionFact {
  readonly labelKey: CatalogKey;
  /** `null` while the question is still open. */
  readonly value: string | null;
}

export interface CorrectionChange {
  readonly label: string;
  readonly was: string;
  readonly willBe: string;
}

interface SummaryInput {
  readonly state: CorrectionFormState;
  readonly targets: readonly CorrectionTargetOption[];
  readonly manager: boolean;
}

const targetOf = ({ state, targets }: Pick<SummaryInput, "state" | "targets">) =>
  targets.find((candidate) => candidate.id === state.targetEventId);

const timeOf = (target: CorrectionTargetOption) =>
  formatBrusselsTime(new Date(target.occurredAtIso));

/** The new time of an "adjust", with its day when that is not the chosen one. */
function newTimeOf(input: SummaryInput): string | null {
  const { state, targets } = input;
  if (!targetOf(input)) return state.time || null;
  const instant = adjustedInstant(state, targets);
  return instant ? describeInstant(instant, state.date) : null;
}

function momentOf(input: SummaryInput): string | null {
  const { state } = input;
  if (state.kind !== "add") {
    const removal = chosenRemoval(state, input.targets);
    if (removal && removal.kind !== "moment") {
      return t("correctionForm.removeOption", {
        what: t(REMOVE_KEYS[removal.kind]),
        range: describeSpan(removal.events, state.date),
      });
    }
    const target = targetOf(input);
    return target
      ? describeMoment(eventLabel(target.type), timeOf(target), target.dayLabel)
      : null;
  }
  if (state.eventType === null) return null;
  const label = eventLabel(state.eventType);
  // The date shows only for a moment that is not on the chosen day.
  const instant = addInstants(state)?.[0];
  const time = instant ? describeInstant(instant, state.date) : state.time;
  return time ? describeMoment(label, time) : label;
}

/** The facts in the order the wizard asks for them. */
export function correctionFacts(
  input: SummaryInput & {
    readonly dayLabel: string | null;
    /** `add` with more than one site to choose from: the one it goes to, or `null`. */
    readonly siteName?: string | null | undefined;
  },
): CorrectionFact[] {
  const { state, manager, dayLabel, siteName } = input;
  const facts: CorrectionFact[] = [
    {
      labelKey: "correctionForm.summaryKind",
      value:
        state.kind === null
          ? null
          : t(
              state.kind === "add" && state.eventType
                ? addSummaryKey(state.eventType, manager)
                : KIND_KEYS[manager ? "manager" : "employee"][state.kind],
            ),
    },
    { labelKey: "correctionForm.summaryDay", value: dayLabel },
    // A moment can be filled in ahead for the first day: no answer before the day is one.
    {
      labelKey: "correctionForm.summaryMoment",
      value: dayLabel === null ? null : momentOf(input),
    },
  ];
  if (state.kind === "add" && isPairChoice(state.eventType)) {
    const end = addInstants(state)?.[1];
    facts.push({
      labelKey: "correctionForm.summaryEnd",
      value: end ? describeInstant(end, state.date) : null,
    });
  }
  if (state.kind === "adjust") {
    facts.push({
      labelKey: "correctionForm.summaryNewTime",
      value: newTimeOf(input),
    });
    if (lateBreakOf(state, input.targets)) {
      const end = lateBreakEnd(state, input.targets);
      facts.push({
        labelKey: "correctionForm.summaryBreakEnd",
        value: end ? describeInstant(end, state.date) : null,
      });
    }
  }
  if (state.kind === "add" && siteName !== undefined) {
    facts.push({ labelKey: "manageCorrection.siteLabel", value: siteName });
  }
  const reason = state.reason.trim();
  facts.push({
    labelKey: "correctionForm.summaryReason",
    // An employee may leave it out; on the last step that is an answer too.
    value:
      reason ||
      (state.step === 3 && !manager ? t("correctionForm.summaryNoReason") : null),
  });
  return facts;
}

/** "Was" and "wordt", once there is something to compare. */
export function correctionChange(input: SummaryInput): CorrectionChange | null {
  const { state } = input;
  if (state.kind === "add") {
    const instants = addInstants(state);
    if (instants === null || state.eventType === null) return null;
    return {
      label: eventLabel(state.eventType),
      was: t("questions.wasNone"),
      willBe: instants.map((instant) => describeInstant(instant, state.date)).join("–"),
    };
  }
  const target = targetOf(input);
  if (!target || state.kind === null) return null;
  const label = eventLabel(target.type);
  const was = describeInstant(new Date(target.occurredAtIso), state.date);
  if (state.kind === "remove") {
    const removal = chosenRemoval(state, input.targets);
    const willBe = t("questions.willBeRemoved");
    return removal && removal.kind !== "moment"
      ? {
          label: t(REMOVED_KEYS[removal.kind]),
          was: describeSpan(removal.events, state.date),
          willBe,
        }
      : { label, was, willBe };
  }
  const willBe = newTimeOf(input);
  return willBe ? { label, was, willBe } : null;
}
