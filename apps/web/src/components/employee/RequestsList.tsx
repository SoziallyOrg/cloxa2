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
import { PRESSABLE_SURFACE } from "../ui/pressable";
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
  // Both belong to one question: another one can be open by the time the answer
  // comes in, and must not look as if it was withdrawn or refused.
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null);
  const [failed, setFailed] = useState<{
    id: string;
    about: string;
    key: CatalogKey;
  } | null>(null);
  const [pending, startTransition] = useTransition();
  const selected = rows.find((row) => row.id === selectedId) ?? null;
  // The question whose panel is on screen, until it has really closed: the
  // success notice waits for that (behind a modal nobody can read it).
  const openId = useRef<string | null>(null);
  const announceOnClose = useRef(false);
  const listRef = useRef<HTMLUListElement>(null);
  useMarkShownChanges(employeeId, listRef, rows);

  function select(id: string) {
    setFailed(null);
    setSelectedId(id);
    openId.current = id;
  }

  function closed() {
    const id = openId.current;
    setSelectedId(null);
    openId.current = null;
    // The reason was read in the panel. Not when it closed by itself, because the
    // question left the (filtered) list: then it still has to be said.
    if (failed?.id === id && rows.some((row) => row.id === id)) setFailed(null);
    if (announceOnClose.current) {
      announceOnClose.current = false;
      setWithdrawn(true);
    }
  }

  function withdraw({ id, title, dayLabel, shortDate }: RequestRow) {
    setFailed(null);
    setWithdrawn(false);
    setWithdrawingId(id);
    startTransition(async () => {
      const formData = new FormData();
      formData.set("id", id);
      const call = await callAction(
        () => withdrawAction(formData),
        "questions.withdrawFailed",
      );
      const result = call.ok ? call.value : call;
      if (!result.ok) {
        // The panel stays open: the reason shows there, next to the (refreshed)
        // status, or above the list when this question is no longer open.
        setFailed({
          id,
          about: t("questions.withdrawFailedNotice", {
            title,
            day: dayLabel ?? shortDate,
          }),
          key: result.errorKey ?? "questions.withdrawFailed",
        });
        return;
      }
      if (openId.current === id) {
        announceOnClose.current = true;
        setSelectedId(null);
      } else {
        setWithdrawn(true);
      }
    });
  }

  return (
    <>
      {withdrawn ? (
        <Notice tone="success" onDismiss={() => setWithdrawn(false)}>
          {t("questions.withdrawDone")}
        </Notice>
      ) : null}
      {failed && selected === null ? (
        <ErrorNotice
          errorKey={failed.key}
          about={failed.about}
          onDismiss={() => setFailed(null)}
        />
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
                  "focus-ring flex h-full w-full flex-col gap-3 rounded-card p-4 text-left",
                  row.fromManager
                    ? "border border-line bg-fill pressable"
                    : cx("bg-card shadow-card", PRESSABLE_SURFACE),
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
                  <ChangeTiles key={index} label={change.typeLabel} {...change} />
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
              <ChangeTiles key={index} label={change.typeLabel} {...change} />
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
            {failed?.id === selected.id ? (
              <ErrorNotice errorKey={failed.key} onDismiss={() => setFailed(null)} />
            ) : null}
            {selected.pending ? (
              <div className="flex flex-col gap-2">
                <Button
                  variant="danger"
                  wide
                  loading={pending && withdrawingId === selected.id}
                  onClick={() => withdraw(selected)}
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
