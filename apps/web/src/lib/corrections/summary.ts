/**
 * What the correction wizard has so far, in words: the facts of its summary and the
 * "was / wordt" the other side will decide on. Pure.
 */
import { brusselsDayKey } from "@cloxa/domain";
import { formatBrusselsTime, t, type CatalogKey } from "@cloxa/i18n";

import {
  addInstants,
  addSummaryKey,
  adjustedInstant,
  describeInstant,
  describeMoment,
  isPairChoice,
  type CorrectionFormState,
  type CorrectionTargetOption,
} from "./form";
import { eventLabel, KIND_KEYS } from "./labels";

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

/** The new time of an "adjust", with its day when that is not the registration's own. */
function newTimeOf(
  state: CorrectionFormState,
  target: CorrectionTargetOption | undefined,
): string | null {
  if (!target) return state.time || null;
  const instant = adjustedInstant(state, target);
  return instant
    ? describeInstant(instant, brusselsDayKey(Date.parse(target.occurredAtIso)))
    : null;
}

function momentOf(input: SummaryInput): string | null {
  const { state } = input;
  if (state.kind !== "add") {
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
  input: SummaryInput & { readonly dayLabel: string | null },
): CorrectionFact[] {
  const { state, manager, dayLabel } = input;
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
      value: newTimeOf(state, targetOf(input)),
    });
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
  const was = timeOf(target);
  if (state.kind === "remove") {
    return { label, was, willBe: t("questions.willBeRemoved") };
  }
  const willBe = newTimeOf(state, target);
  return willBe ? { label, was, willBe } : null;
}
