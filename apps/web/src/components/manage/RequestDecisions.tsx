"use client";

import {
  createContext,
  startTransition,
  use,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { t } from "@cloxa/i18n";

import { callAction } from "@/lib/actions/call";
import type { ManageActionResult } from "@/lib/manage/errors";

import { Notice } from "../ui/Notice";
import {
  isOutdatedDecision,
  nextRequestId,
  type Decision,
  type DecisionState,
} from "./decision-state";

/** Who and which day, for the line that says what happened. */
export interface DecisionSubject {
  readonly id: string;
  readonly name: string;
  readonly day: string;
}

interface Outcome extends DecisionSubject {
  readonly decision: Decision;
  /** Where focus goes once the decided request has left the list. */
  readonly nextId: string | null;
}

interface RequestDecisionsValue {
  stateOf: (id: string) => DecisionState;
  openReject: (id: string) => void;
  setDraft: (id: string, draft: string) => void;
  cancelReject: (id: string) => void;
  decide: (
    subject: DecisionSubject,
    decision: Decision,
    send: () => Promise<ManageActionResult>,
  ) => void;
  /** The last decision that went through. */
  outcome: Outcome | null;
  dismiss: () => void;
}

const RequestDecisionsContext = createContext<RequestDecisionsValue | null>(null);

const NOTHING: DecisionState = {};

/**
 * One memory for every request card around one list. A card comes and goes
 * (another row, another tab, a closed panel), so the typed reason, the refusal
 * and the "on its way" state live here, per request id: a draft can never show
 * up at somebody else's request.
 */
export function RequestDecisionsProvider({ children }: { children: ReactNode }) {
  const [states, setStates] = useState<Readonly<Record<string, DecisionState>>>({});
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const focused = useRef<Outcome | null>(null);

  // After every render: the new list and the outcome need not arrive together.
  useEffect(() => {
    if (!outcome || focused.current === outcome) return;
    if (document.querySelector(itemSelector(outcome.id))) return;
    focused.current = outcome;
    focusAfterDecision(outcome.nextId);
  });

  const patch = (id: string, change: (current: DecisionState) => DecisionState) =>
    setStates((all) => ({ ...all, [id]: change(all[id] ?? NOTHING) }));

  const decide: RequestDecisionsValue["decide"] = (subject, decision, send) => {
    const { id } = subject;
    // Read now, while the request is still in the list.
    const nextId = nextRequestId(listedIds(), id);
    patch(id, (current) => ({ ...current, sending: decision, errorKey: undefined }));
    startTransition(async () => {
      const call = await callAction(send, "manageVragen.errorGeneric");
      const errorKey = !call.ok
        ? call.errorKey
        : call.value.ok
          ? null
          : call.value.errorKey;
      if (errorKey === null) {
        // With the refreshed list, not ahead of it.
        startTransition(() => setOutcome({ ...subject, decision, nextId }));
        return;
      }
      patch(id, (current) => ({
        ...current,
        sending: undefined,
        errorKey,
        // A form that is open and still empty gets the ready reason too.
        ...(current.draft === "" && isOutdatedDecision(errorKey)
          ? { draft: t("manageVragen.rejectNotePrefill") }
          : {}),
      }));
    });
  };

  const value: RequestDecisionsValue = {
    stateOf: (id) => states[id] ?? NOTHING,
    openReject: (id) =>
      patch(id, (current) => ({
        ...current,
        draft:
          current.draft ??
          (isOutdatedDecision(current.errorKey)
            ? t("manageVragen.rejectNotePrefill")
            : ""),
      })),
    setDraft: (id, draft) => patch(id, (current) => ({ ...current, draft })),
    cancelReject: (id) => patch(id, (current) => ({ ...current, draft: undefined })),
    decide,
    outcome,
    dismiss: () => setOutcome(null),
  };

  return <RequestDecisionsContext value={value}>{children}</RequestDecisionsContext>;
}

export function useRequestDecisions(): RequestDecisionsValue {
  const value = use(RequestDecisionsContext);
  if (!value) throw new Error("useRequestDecisions needs a RequestDecisionsProvider");
  return value;
}

/** One line above the list: the request itself is gone by then. */
export function DecisionNotice() {
  const { outcome, dismiss } = useRequestDecisions();
  if (!outcome) return null;
  return (
    <div data-request-notice="">
      {/* Focus belongs to the next request, not to this line. */}
      <Notice tone="success" autoFocus={false} onDismiss={dismiss}>
        {t(
          outcome.decision === "approved"
            ? "manageVragen.approvedNotice"
            : "manageVragen.rejectedNotice",
          { name: outcome.name, day: outcome.day },
        )}
      </Notice>
    </div>
  );
}

/** A request's place in a list carries `data-request-item={id}`. */
function itemSelector(id: string): string {
  return `[data-request-item="${id}"]`;
}

function listedIds(): string[] {
  return [...document.querySelectorAll<HTMLElement>("[data-request-item]")].map(
    (item) => item.dataset["requestItem"] ?? "",
  );
}

/**
 * To the next request (its "Bekijken" in the table, its heading on a card), or
 * to the list's heading when there is none.
 */
function focusAfterDecision(nextId: string | null): void {
  const notice = document.querySelector("[data-request-notice]");
  // Looking at something else by now: leave focus where it is.
  if (!notice) return;
  // The cards and the table are both in the page; only one of them is shown.
  const next = nextId
    ? [...document.querySelectorAll<HTMLElement>(itemSelector(nextId))].find(
        (item) => item.getClientRects().length > 0,
      )
    : undefined;
  const target =
    next?.querySelector<HTMLElement>("h3, button") ??
    notice.closest("dialog, aside")?.querySelector<HTMLElement>("h2") ??
    document.querySelector<HTMLElement>("h1");
  if (!target) return;
  if (!target.matches("button")) target.tabIndex = -1;
  // A drawer that is still closing keeps the page behind it inert.
  const dialog = document.querySelector("dialog[open]");
  if (dialog && !dialog.contains(target)) {
    dialog.addEventListener("close", () => target.focus(), { once: true });
  } else {
    target.focus();
  }
}
