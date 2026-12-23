"use client";

import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type ReactNode,
  type RefObject,
} from "react";

import { t, type CatalogKey } from "@cloxa/i18n";

import type { WithdrawCorrectionResult } from "@/app/app/vragen/actions";
import { callAction } from "@/lib/actions/call";
import { markChangesSeen, seenOnScreen } from "@/lib/employee/seen";

import { ErrorNotice } from "../ui/ActionError";
import { Button } from "../ui/Button";
import { cx } from "../ui/cx";
import { Notice } from "../ui/Notice";
import { EditPanel } from "../ui/EditPanel";
import type { StatusTone } from "../ui/StatusLine";
import { ChangeTiles } from "./ChangeTiles";
import type { RequestChange } from "./request-changes";
import { StatusChip } from "./StatusChip";

/** One question, formatted on the server. */
export interface RequestRow {
  id: string;
  /** Recorded by a manager (ADR 010): shown as information, not as a question. */
  fromManager: boolean;
  /** "Een tijd klopt niet", or the date when the kind is unknown. */
  title: string;
  /** "28 september 2026". */
  date: string;
  /** "ma 28 sep", in the list. */
  shortDate: string;
  statusLabel: string;
  statusTone: StatusTone;
  pending: boolean;
  reason: string | null;
  managerNote: string | null;
  /** Was / Wordt per registration; empty when the proposal could not be read. */
  changes: readonly RequestChange[];
  /** The day the change is about, when known. */
  dayLabel: string | null;
}

export interface RequestsListProps {
  employeeId: string;
  rows: readonly RequestRow[];
  /** Shown instead of the cards when a filter leaves none. */
  empty: ReactNode;
  withdrawAction: (formData: FormData) => Promise<WithdrawCorrectionResult>;
}

/** How much of a card must be in the window before it counts as shown. */
const SHOWN_SHARE = 0.5;

/**
 * A manager's change counts as seen once its card was really on screen, with
 * the page visible; until then Klok keeps showing it (`lib/employee/seen`).
 */
function useMarkShownChanges(
  employeeId: string,
  listRef: RefObject<HTMLUListElement | null>,
  rows: readonly RequestRow[],
) {
  useEffect(() => {
    const cards = listRef.current?.querySelectorAll("[data-manager-change]");
    if (!cards || cards.length === 0) return;
    const onScreen = new Set<string>();
    const mark = () =>
      markChangesSeen(employeeId, seenOnScreen(onScreen, document.visibilityState));
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = entry.target.getAttribute("data-manager-change");
          if (id === null) continue;
          if (entry.intersectionRatio >= SHOWN_SHARE) onScreen.add(id);
          else onScreen.delete(id);
        }
        mark();
      },
      // Not what only peeks out behind the tab bar and "Nieuwe vraag".
      { threshold: SHOWN_SHARE, rootMargin: "0px 0px -96px 0px" },
    );
    cards.forEach((card) => observer.observe(card));
    document.addEventListener("visibilitychange", mark);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", mark);
    };
  }, [employeeId, listRef, rows]);
}

/**
 * The questions as white cards: what it is about, a coloured status chip with
 * its word, and Was / Wordt. Choosing one opens its detail; a question still
 * waiting can be withdrawn there.
 */
export function RequestsList({
  employeeId,
  rows,
  empty,
  withdrawAction,
}: RequestsListProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [withdrawn, setWithdrawn] = useState(false);
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);
  const [pending, startTransition] = useTransition();
  const selected = rows.find((row) => row.id === selectedId) ?? null;
  // The success notice waits until the panel has closed: behind a modal it
  // can neither take focus nor be read.
  const panelClosed = useRef(true);
  const announceOnClose = useRef(false);
  const listRef = useRef<HTMLUListElement>(null);
  useMarkShownChanges(employeeId, listRef, rows);

  function select(id: string | null) {
    setErrorKey(null);
    setSelectedId(id);
    if (id !== null) panelClosed.current = false;
  }

  function closed() {
    select(null);
    panelClosed.current = true;
    if (announceOnClose.current) {
      announceOnClose.current = false;
      setWithdrawn(true);
    }
  }

  function withdraw(id: string) {
    setErrorKey(null);
    setWithdrawn(false);
    startTransition(async () => {
      const formData = new FormData();
      formData.set("id", id);
      const call = await callAction(
        () => withdrawAction(formData),
        "questions.withdrawFailed",
      );
      const result = call.ok ? call.value : call;
      if (!result.ok) {
        // Keep the sheet open: the reason shows here, next to the (refreshed) status.
        setErrorKey(result.errorKey ?? "questions.withdrawFailed");
        return;
      }
      // Closed by hand meanwhile: say it now.
      if (panelClosed.current) setWithdrawn(true);
      else announceOnClose.current = true;
      setSelectedId(null);
    });
  }

  return (
    <>
      {withdrawn ? (
        <Notice tone="success" onDismiss={() => setWithdrawn(false)}>
          {t("questions.withdrawDone")}
        </Notice>
      ) : null}
      {rows.length === 0 ? (
        empty
      ) : (
        <ul ref={listRef} className="grid gap-3 lg:grid-cols-2">
          {rows.map((row) => (
            <li key={row.id} data-manager-change={row.fromManager ? row.id : undefined}>
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() => select(row.id)}
                className={cx(
                  "focus-ring flex h-full w-full flex-col gap-3 rounded-card p-4 text-left pressable",
                  row.fromManager
                    ? "border border-line bg-fill"
                    : "bg-card shadow-card",
                )}
              >
                <span className="flex items-start justify-between gap-3">
                  <span className="flex min-w-0 flex-col">
                    <span className="text-headline break-words">{row.title}</span>
                    <span className="text-subhead text-ink-2">
                      {row.dayLabel ?? row.shortDate}
                    </span>
                  </span>
                  {row.fromManager ? null : (
                    <StatusChip tone={row.statusTone} label={row.statusLabel} />
                  )}
                </span>
                {row.changes.map((change, index) => (
                  <ChangeTiles key={index} {...change} />
                ))}
                {row.reason ? (
                  <span className="line-clamp-2 text-body text-ink-2">
                    {row.reason}
                  </span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      )}
      <EditPanel
        open={selected !== null}
        onClose={closed}
        title={selected?.title ?? ""}
      >
        {selected ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              {selected.fromManager ? null : (
                <StatusChip tone={selected.statusTone} label={selected.statusLabel} />
              )}
              <p className="text-subhead text-ink-2">
                {selected.fromManager
                  ? t("questions.managerOriginOn", { date: selected.date })
                  : selected.date}
              </p>
            </div>
            {selected.changes.map((change, index) => (
              <ChangeTiles key={index} {...change} />
            ))}
            {selected.reason ? (
              <section className="flex flex-col gap-1 rounded-card bg-card p-4 shadow-card">
                <h3 className="text-footnote font-bold text-ink-2">
                  {selected.fromManager
                    ? t("questions.managerReason")
                    : t("questions.detailReason")}
                </h3>
                <p className="text-body break-words">{selected.reason}</p>
              </section>
            ) : null}
            {selected.managerNote ? (
              <section className="flex flex-col gap-1 rounded-card bg-card p-4 shadow-card">
                <h3 className="text-footnote font-bold text-ink-2">
                  {t("questions.detailNote")}
                </h3>
                <p className="text-body break-words">{selected.managerNote}</p>
              </section>
            ) : null}
            {errorKey ? (
              <ErrorNotice errorKey={errorKey} onDismiss={() => setErrorKey(null)} />
            ) : null}
            {selected.pending ? (
              <div className="flex flex-col gap-2">
                <Button
                  variant="danger"
                  wide
                  loading={pending}
                  onClick={() => withdraw(selected.id)}
                >
                  {t("questions.withdraw")}
                </Button>
                <p className="px-4 text-center text-footnote text-ink-2">
                  {t("questions.withdrawHint")}
                </p>
              </div>
            ) : null}
          </>
        ) : null}
      </EditPanel>
    </>
  );
}
