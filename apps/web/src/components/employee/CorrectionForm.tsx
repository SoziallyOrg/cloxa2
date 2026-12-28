"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";

import { formatBrusselsTime, t } from "@cloxa/i18n";
import type { RequestCorrectionInput } from "@cloxa/db";

import { callAction } from "@/lib/actions/call";
import { daysToPick, type CorrectionDay } from "@/lib/corrections/days";
import {
  addInstants,
  buildCorrectionPayload,
  canAdvance,
  dayChoiceLabel,
  dayOffsetOf,
  dayOffsetsFor,
  describeInstant,
  describeMoment,
  describeSpan,
  endLimit,
  INITIAL_CORRECTION_FORM_STATE,
  isPairChoice,
  lateBreakEnd,
  lateBreakOf,
  siteOf,
  withOnlyTarget,
  type CorrectionFormState,
  type CorrectionTargetOption,
  type DayOffset,
  type EndLimit,
} from "@/lib/corrections/form";
import {
  ADD_CHOICES,
  CORRECTION_KINDS,
  eventLabel,
  KIND_KEYS,
  REMOVE_KEYS,
} from "@/lib/corrections/labels";
import { removalsOf } from "@/lib/corrections/removal";
import {
  clampScreen,
  furthestScreen,
  nextScreen,
  previousScreen,
  screenOf,
  screenState,
  type WizardScreen,
} from "@/lib/corrections/screens";

import { ErrorNotice } from "../ui/ActionError";
import { BackNavLink } from "../ui/BackNavLink";
import { Button, buttonClassName } from "../ui/Button";
import { cx } from "../ui/cx";
import { error as errorHaptic, tap } from "../ui/haptics";
import { List, Row, Section } from "../ui/List";
import { NavBar } from "../ui/NavBar";
import { PageContent } from "../ui/PageContent";
import { inputClassName } from "../ui/TextInput";
import { WIZARD_ACTION, WIZARD_GRID } from "./correction-layout";
import { CorrectionSummary } from "./CorrectionSummary";
import { useWizardHistory } from "./useWizardHistory";

/** The manager's variant (ADR 010): a correction for someone else, reason required. */
export interface ManagerFormConfig {
  employeeName: string;
}

export interface CorrectionFormProps {
  /** The employee's assigned, active sites (at least one). */
  sites: readonly { id: string; name: string }[];
  /** The site proposed for an added registration; `null` when it is not known. */
  siteId: string | null;
  /** Set for a manager correcting an employee; the employee wizard leaves it out. */
  manager?: ManagerFormConfig;
  /** A starting point, e.g. a forgotten clock-out (kind, type, day and time filled in). */
  initial?: Partial<CorrectionFormState>;
  /** The last 14 days, newest first, each with its events. */
  days: readonly CorrectionDay[];
  /** Set when started from a day or shift ("Klopt er iets niet?"): no day list then. */
  preselectedDate: string | null;
  /** A note under the title on every step (the manager wizard: "already asked"). */
  notice?: React.ReactNode;
  /** Where the first step's back button goes: the page this was opened from. */
  back: { href: string; label: string };
  /** `undefined` when the action redirected (the router is already navigating). */
  submitAction: (
    input: RequestCorrectionInput,
  ) => Promise<{ ok: boolean; errorKey?: string } | undefined>;
}

type Key = Parameters<typeof t>[0];

/** One screen of the wizard; each is "pushed" onto the one before it. */
type View = WizardScreen | "done";

/** Three bars plus "Stap 1 van 3": where you are in the wizard (the words carry it, not the colour). */
function StepDots({ step }: { step: 1 | 2 | 3 }) {
  return (
    <div className="flex items-center gap-3 px-1">
      <span aria-hidden="true" className="flex gap-1.5">
        {[1, 2, 3].map((bar) => (
          <span
            key={bar}
            className={cx(
              "h-2 w-10 rounded-full",
              bar <= step ? "bg-forest" : "bg-track",
            )}
          />
        ))}
      </span>
      <p className="text-subhead font-semibold text-ink-2">
        {t("correctionForm.stepOf", { step })}
      </p>
    </div>
  );
}

/** The bottom action, in reach of the thumb; a button of normal width on a desktop. */
function BottomAction({
  error,
  children,
  className,
}: {
  error?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cx(WIZARD_ACTION, className)}>
      {error}
      <div className="w-full md:max-w-xs">{children}</div>
    </div>
  );
}

/**
 * "Klopt er iets niet?" as pushed screens, one question each: what is
 * wrong, which day (unless it came with the link), which moment, and why.
 * Steps don't animate: the heading and progress stay put, the fields below
 * change, and focus moves to the new heading. Every step forward is a history
 * entry, so the browser's back button goes back one step.
 * The step logic lives in `lib/corrections/form` and `screens`.
 */
export function CorrectionForm({
  sites,
  siteId: proposedSiteId,
  manager,
  initial,
  days,
  preselectedDate,
  notice,
  back,
  submitAction,
}: CorrectionFormProps) {
  const router = useRouter();
  const [state, setState] = useState<CorrectionFormState>({
    ...INITIAL_CORRECTION_FORM_STATE,
    date: preselectedDate ?? days[0]?.key ?? "",
    ...initial,
  });
  const [chosenSiteId, setChosenSiteId] = useState(proposedSiteId);
  const reasonRequired = manager !== undefined;
  // Step 2 starts with "Welke dag?" unless the day came with the link.
  const askDay = preselectedDate === null;
  const [dayChosen, setDayChosen] = useState(!askDay);
  // Stays true on the way back to an earlier step: the day is still the answer.
  const [dayPicked, setDayPicked] = useState(!askDay);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<Key | null>(null);
  const [done, setDone] = useState(false);

  const day = days.find((candidate) => candidate.key === state.date);
  const targets = useMemo(() => day?.targets ?? [], [day]);
  // What the screens show and send: the state, with a day's only registration chosen.
  const answers = useMemo(() => withOnlyTarget(state, targets), [state, targets]);
  const siteId = siteOf(chosenSiteId, day?.siteId ?? null, sites);
  const payload = useMemo(
    () => buildCorrectionPayload(answers, siteId, { reasonRequired }, targets),
    [answers, siteId, reasonRequired, targets],
  );

  // An employee's new end time comes after the registration before it, and an
  // added registration has a site: until then the moment is not complete.
  const after = manager ? null : endLimit(answers, targets);
  const momentOpen =
    (after?.tooEarly ?? false) || (answers.kind === "add" && siteId === null);

  const view: View = done ? "done" : screenOf(state.step, dayChosen);

  const momentTitle =
    state.kind === "remove"
      ? t("correctionForm.step2TitleRemove")
      : t("correctionForm.step2Title");
  const TITLES: Record<View, string> = {
    kind: manager
      ? t("manageCorrection.title", { name: manager.employeeName })
      : t("correctionForm.step1Title"),
    day: t("correctionForm.dayTitle"),
    moment: momentTitle,
    reason: t("correctionForm.step3Title"),
    done: t("correctionForm.doneTitle"),
  };

  /** A step change within the wizard (no route change, no motion). */
  function show(screen: WizardScreen) {
    const next = screenState(screen, askDay);
    setError(null);
    setDayChosen(next.dayChosen);
    setState((current) => ({ ...current, step: next.step }));
  }

  const wizard = useWizardHistory({
    screen: view === "done" || submitting ? null : view,
    show,
    clamp: (wanted) =>
      clampScreen(
        wanted,
        furthestScreen(answers, targets, { askDay, tooEarly: momentOpen }),
        askDay,
      ),
  });

  // Keyboard and screen-reader users land on the new step's heading.
  const frame = useRef<HTMLDivElement>(null);
  const firstView = useRef(true);
  useEffect(() => {
    if (firstView.current) {
      firstView.current = false;
      return;
    }
    const heading = frame.current?.querySelector("h1");
    heading?.setAttribute("tabindex", "-1");
    heading?.focus({ preventScroll: true });
  }, [view]);

  function goBackOneScreen() {
    const previous = view === "done" ? null : previousScreen(view, askDay);
    // Not while sending: the history is folded to its first entry then.
    if (previous && !submitting) wizard.back(previous);
  }

  async function handleSubmit() {
    if (payload === null || submitting) return;
    const toSubmit = payload;
    setSubmitting(true);
    setError(null);
    // The redirect or the "done" screen takes the place of the whole wizard, so
    // back afterwards never opens a finished form.
    await wizard.fold();
    // A redirect thrown by the action is passed on to the router by callAction.
    const call = await callAction(
      () => submitAction(toSubmit),
      "correctionForm.genericError",
    );
    const result = call.ok ? call.value : call;
    // A redirect from the action: the router is on its way, keep the button busy.
    if (result === undefined) return;
    setSubmitting(false);
    if (!result.ok) {
      wizard.unfold();
      errorHaptic();
      setError((result.errorKey as Key | undefined) ?? "correctionForm.genericError");
      return;
    }
    tap();
    // The manager action only returns a refusal: on success it redirects, and
    // `result` is `undefined` above. So from here on this is the employee flow.
    setDone(true);
    router.refresh();
  }

  const navBack =
    view === "done"
      ? undefined
      : view === "kind"
        ? back
        : { label: t("common.back"), onClick: goBackOneScreen };
  const pickable = daysToPick(days, state.kind);
  // Another kind can take the picked day out of the list: then it is no answer any more.
  const pickedDay =
    dayPicked && (!askDay || pickable.some((candidate) => candidate.key === day?.key))
      ? day
      : undefined;

  return (
    <PageContent className="flex flex-1 flex-col">
      <div ref={frame} className="contents">
        <NavBar
          title={TITLES[view]}
          {...(navBack ? { back: navBack } : {})}
          {...(view === "moment" && day
            ? { subtitle: day.longLabel }
            : manager && view !== "kind"
              ? {
                  subtitle: t("manageCorrection.title", { name: manager.employeeName }),
                }
              : {})}
        />
      </div>

      <div key={view} className="flex flex-1 flex-col">
        {notice && view !== "done" ? (
          <div className="px-gutter pb-3 md:px-gutter-desktop">{notice}</div>
        ) : null}

        {view === "done" ? (
          <>
            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center md:flex-none md:pb-8">
              <span
                aria-hidden="true"
                className="on-forest mb-2 flex size-20 items-center justify-center rounded-hero bg-forest text-lime motion-safe:animate-pop-in"
              >
                <Check className="size-8" strokeWidth={2.5} />
              </span>
              <p role="status" className="text-title-3 font-semibold">
                {t("correctionForm.submitted")}
              </p>
              <p className="max-w-sm text-body text-ink-2">
                {t("correctionForm.doneBody")}
              </p>
            </div>
            <BottomAction className="md:items-center">
              <BackNavLink
                href="/app/vragen"
                finished
                className={buttonClassName("primary", "md", true)}
              >
                {t("correctionForm.toQuestions")}
              </BackNavLink>
            </BottomAction>
          </>
        ) : (
          <div className={WIZARD_GRID}>
            <List className="pb-6">
              <StepDots step={state.step} />
              {view === "kind" ? (
                <Section header={manager ? t("correctionForm.step1Title") : undefined}>
                  {CORRECTION_KINDS.map((kind) => (
                    <Row
                      key={kind}
                      aria-pressed={state.kind === kind}
                      title={t(KIND_KEYS[manager ? "manager" : "employee"][kind])}
                      checked={state.kind === kind}
                      onClick={() =>
                        setState((current) => ({
                          ...current,
                          kind,
                          targetEventId: null,
                          dayOffset: null,
                        }))
                      }
                    />
                  ))}
                </Section>
              ) : null}

              {view !== "day" ? null : pickable.length === 0 ? (
                <p className="px-1 text-body text-ink-2">
                  {t("correctionForm.noDaysWithHours")}
                </p>
              ) : (
                <Section>
                  {pickable.map((candidate) => (
                    <Row
                      key={candidate.key}
                      aria-label={`${candidate.label}, ${candidate.summary}`}
                      title={candidate.label}
                      subtitle={candidate.summary}
                      chevron
                      onClick={() => {
                        setState((current) => ({
                          ...current,
                          date: candidate.key,
                          targetEventId: null,
                          dayOffset: null,
                          // An open shift has no "forgotten clock-out" to add.
                          eventType:
                            !manager &&
                            candidate.hasOpenShift &&
                            current.eventType === "clock_out"
                              ? null
                              : current.eventType,
                        }));
                        setDayPicked(true);
                        wizard.forward("moment");
                      }}
                    />
                  ))}
                </Section>
              )}

              {view === "moment" ? (
                <MomentStep
                  state={answers}
                  targets={targets}
                  setState={setState}
                  manager={manager !== undefined}
                  sites={sites}
                  siteId={siteId}
                  setSiteId={setChosenSiteId}
                  noClockOutAdd={!manager && (day?.hasOpenShift ?? false)}
                  after={after}
                />
              ) : null}

              {view === "reason" ? (
                <ReasonStep
                  reason={state.reason}
                  setReason={(reason) =>
                    setState((current) => ({ ...current, reason }))
                  }
                  manager={reasonRequired}
                />
              ) : null}
            </List>

            <CorrectionSummary
              state={answers}
              targets={targets}
              dayLabel={pickedDay?.longLabel ?? null}
              siteName={
                sites.length > 1
                  ? (sites.find((site) => site.id === siteId)?.name ?? null)
                  : undefined
              }
              managerFor={manager?.employeeName}
            />

            {view === "day" ? null : (
              <BottomAction
                error={
                  error ? (
                    <ErrorNotice errorKey={error} onDismiss={() => setError(null)} />
                  ) : null
                }
              >
                {view === "reason" ? (
                  <Button
                    wide
                    loading={submitting}
                    disabled={payload === null}
                    onClick={() => void handleSubmit()}
                  >
                    {manager
                      ? t("manageCorrection.submit")
                      : t("correctionForm.submit")}
                  </Button>
                ) : (
                  <Button
                    wide
                    disabled={
                      !canAdvance(answers, targets, { reasonRequired }) ||
                      (view === "moment" && momentOpen)
                    }
                    onClick={() => {
                      const next = nextScreen(view, askDay);
                      if (next) wizard.forward(next);
                    }}
                  >
                    {t("correctionForm.next")}
                  </Button>
                )}
              </BottomAction>
            )}
          </div>
        )}
      </div>
    </PageContent>
  );
}

interface StepProps {
  state: CorrectionFormState;
  targets: readonly CorrectionTargetOption[];
  setState: React.Dispatch<React.SetStateAction<CorrectionFormState>>;
}

/** Step 2: which moment (and its time), or which registration to change. */
function MomentStep({
  state,
  targets,
  setState,
  manager,
  sites,
  siteId,
  setSiteId,
  noClockOutAdd,
  after,
}: StepProps & {
  manager: boolean;
  sites: readonly { id: string; name: string }[];
  siteId: string | null;
  setSiteId: (id: string) => void;
  /** The shift is still open: a clock-out is not "forgotten", it is not there yet. */
  noClockOutAdd: boolean;
  /** A new end time must be after this one. */
  after: EndLimit | null;
}) {
  const needsTime =
    state.kind === "add" || (state.kind === "adjust" && targets.length > 0);
  const pair = state.kind === "add" && isPairChoice(state.eventType);
  const adjusted =
    state.kind === "adjust"
      ? targets.find((target) => target.id === state.targetEventId)
      : undefined;
  // A whole shift starts on the chosen day itself; a time to change has a day once
  // it is clear which one it is.
  const dayOffsets: readonly DayOffset[] =
    state.kind === "add"
      ? state.eventType === "shift_pair"
        ? []
        : [0, 1]
      : adjusted
        ? dayOffsetsFor(adjusted.type)
        : [];
  const dayOffset = dayOffsetOf(state, targets);
  const lateBreak = lateBreakOf(state, targets);

  return (
    <>
      {state.kind === "add" ? (
        <Section header={t("correctionForm.eventTypeLabel")}>
          {ADD_CHOICES.filter((type) => !(noClockOutAdd && type === "clock_out")).map(
            (type) => (
              <Row
                key={type}
                aria-pressed={state.eventType === type}
                title={eventLabel(type)}
                checked={state.eventType === type}
                onClick={() =>
                  setState((current) => ({
                    ...current,
                    eventType: type,
                    // A whole shift starts on the chosen day itself.
                    ...(type === "shift_pair" ? { dayOffset: 0 as const } : {}),
                  }))
                }
              />
            ),
          )}
        </Section>
      ) : targets.length === 0 ? (
        <p className="px-1 text-body text-ink-2">{t("correctionForm.noTargets")}</p>
      ) : state.kind === "remove" ? (
        <RemovalChoice
          state={state}
          targets={targets}
          setState={setState}
          manager={manager}
        />
      ) : (
        <Section header={t("correctionForm.targetLabel")}>
          {targets.map((target) => {
            const label = eventLabel(target.type);
            const time = formatBrusselsTime(new Date(target.occurredAtIso));
            return (
              <Row
                key={target.id}
                aria-pressed={state.targetEventId === target.id}
                aria-label={describeMoment(label, time, target.dayLabel)}
                title={label}
                value={target.dayLabel ? `${time} (${target.dayLabel})` : time}
                checked={state.targetEventId === target.id}
                onClick={() =>
                  setState((current) => ({
                    ...current,
                    targetEventId: target.id,
                    dayOffset: null,
                  }))
                }
              />
            );
          })}
        </Section>
      )}

      {state.kind === "add" && sites.length > 1 ? (
        <Section header={t("manageCorrection.siteLabel")}>
          {sites.map((site) => (
            <Row
              key={site.id}
              aria-pressed={siteId === site.id}
              title={site.name}
              checked={siteId === site.id}
              onClick={() => setSiteId(site.id)}
            />
          ))}
        </Section>
      ) : null}

      {needsTime ? (
        <>
          <TimeField
            id="time"
            label={
              pair
                ? t("correctionForm.startTimeLabel")
                : state.kind === "add"
                  ? t("correctionForm.timeLabel")
                  : t("correctionForm.newTimeLabel")
            }
            value={state.time}
            onChange={(time) => setState((current) => ({ ...current, time }))}
          />
          {after ? (
            <p
              role={after.tooEarly ? "alert" : undefined}
              className={cx(
                "px-1 text-body",
                after.tooEarly ? "font-bold" : "text-ink-2",
              )}
            >
              {t(
                after.tooEarly
                  ? "correctionForm.mustBeAfter"
                  : "correctionForm.afterHint",
                { day: after.day, time: after.time },
              )}
            </p>
          ) : null}
          {/* Past midnight: a night shift's break or clock-out is on the next day. */}
          {dayOffsets.length > 0 ? (
            <DayChoice
              header={t("correctionForm.dayOffsetLabel")}
              value={dayOffset}
              options={dayOffsets.map((offset) => [
                offset,
                dayChoiceLabel(state.date, offset),
              ])}
              onChange={(offset) =>
                setState((current) => ({ ...current, dayOffset: offset }))
              }
            />
          ) : null}
          {lateBreak ? (
            <>
              <TimeField
                id="break-end-time"
                label={t(
                  manager
                    ? "manageCorrection.breakEndLabel"
                    : "correctionForm.breakEndLabel",
                )}
                value={state.breakEndTime}
                onChange={(breakEndTime) =>
                  setState((current) => ({ ...current, breakEndTime }))
                }
              />
              <p
                role={
                  state.breakEndTime && !lateBreakEnd(state, targets)
                    ? "alert"
                    : undefined
                }
                className={cx(
                  "px-1 text-body",
                  state.breakEndTime && !lateBreakEnd(state, targets)
                    ? "font-bold"
                    : "text-ink-2",
                )}
              >
                {t("correctionForm.breakEndHint", {
                  start: formatBrusselsTime(lateBreak.start),
                  stop: state.time,
                })}
              </p>
            </>
          ) : null}
          {pair ? (
            <>
              <TimeField
                id="end-time"
                label={t("correctionForm.endTimeLabel")}
                value={state.endTime}
                onChange={(endTime) => setState((current) => ({ ...current, endTime }))}
              />
              <DayChoice
                header={t("correctionForm.endDayLabel")}
                value={state.endNextDay ? 1 : 0}
                options={([0, 1] as const).map((offset) => [
                  offset,
                  dayChoiceLabel(state.date, dayOffset + offset),
                ])}
                onChange={(value) =>
                  setState((current) => ({ ...current, endNextDay: value === 1 }))
                }
              />
              {state.time && state.endTime && addInstants(state) === null ? (
                <p role="alert" className="px-1 text-body text-ink-2">
                  {t("correctionForm.endBeforeStart")}
                </p>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
    </>
  );
}

/** What can go in one question: a pause, the newest press, or the whole shift. */
function RemovalChoice({
  state,
  targets,
  setState,
  manager,
}: StepProps & { manager: boolean }) {
  const { choices, tooLong } = removalsOf(targets);
  return (
    <Section
      header={t("correctionForm.removeLabel")}
      footer={
        tooLong.length > 0
          ? tooLong.map(({ events }) => (
              <p key={events[0]!.id}>
                {t(
                  manager
                    ? "manageCorrection.removeTooLong"
                    : "correctionForm.removeTooLong",
                  { range: describeSpan(events, state.date) },
                )}
              </p>
            ))
          : undefined
      }
    >
      {choices.map(({ kind, events }) => {
        const first = events[0]!;
        const title = kind === "moment" ? eventLabel(first.type) : t(REMOVE_KEYS[kind]);
        const value =
          kind === "moment"
            ? describeInstant(new Date(first.occurredAtIso), state.date)
            : describeSpan(events, state.date);
        return (
          <Row
            key={first.id}
            aria-pressed={state.targetEventId === first.id}
            aria-label={
              kind === "moment"
                ? describeMoment(title, value)
                : t("correctionForm.removeOption", { what: title, range: value })
            }
            title={title}
            value={value}
            checked={state.targetEventId === first.id}
            onClick={() =>
              setState((current) => ({ ...current, targetEventId: first.id }))
            }
          />
        );
      })}
    </Section>
  );
}

/** A large, calm, filled field: "08:00" in big tabular text, with the native picker behind it. */
function TimeField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="px-1 text-subhead text-ink-2">
        {label}
      </label>
      <input
        id={id}
        type="time"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-16 w-full rounded-control border border-field bg-card px-4 text-large-title text-ink tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest md:max-w-xs"
      />
    </div>
  );
}

/** The real days by name and date: the same big rows as every other choice. */
function DayChoice<T extends number>({
  header,
  value,
  options,
  onChange,
}: {
  header: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) {
  return (
    <Section header={header}>
      {options.map(([optionValue, label]) => (
        <Row
          key={optionValue}
          aria-pressed={value === optionValue}
          title={label}
          checked={value === optionValue}
          onClick={() => onChange(optionValue)}
        />
      ))}
    </Section>
  );
}

/** Step 3: a reason. What will be sent stands under it, or beside it on a wide screen. */
function ReasonStep({
  reason,
  setReason,
  manager,
}: {
  reason: string;
  setReason: (reason: string) => void;
  manager: boolean;
}) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor="reason" className="text-subhead text-ink-2">
        {manager ? t("manageCorrection.reasonLabel") : t("correctionForm.reasonLabel")}{" "}
        <span>
          ({manager ? t("manageCorrection.reasonRequired") : t("ui.optional")})
        </span>
      </label>
      <textarea
        id="reason"
        rows={3}
        maxLength={280}
        required={manager}
        aria-describedby="reason-hint"
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        className={cx(inputClassName, "min-h-28 resize-none py-3")}
      />
      <p id="reason-hint" className="text-subhead text-ink-2">
        {manager ? t("manageCorrection.reasonHint") : t("correctionForm.reasonHint")}
      </p>
    </div>
  );
}
