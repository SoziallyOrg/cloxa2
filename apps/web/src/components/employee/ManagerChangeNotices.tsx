"use client";

import Link from "next/link";
import type { Route } from "next";

import { t } from "@cloxa/i18n";

import {
  objectionHref,
  selectUnseenManagerChanges,
  type ManagerChange,
} from "@/lib/employee/manager-changes";
import { markChangesSeen, markDecisionSeen } from "@/lib/employee/seen";

import { Button, buttonClassName } from "../ui/Button";

import { NewAnswerNotice, useSeenChanges, useUnseenAnswerInFrame } from "./NewAnswer";

/**
 * Klok, under the clock: what is new from the manager. A change in this
 * person's hours gets a card (day, who, reason) with "Klopt niet", which opens
 * the question that undoes it; an answer to a question gets one line. Only the
 * device knows what was seen, so this appears after the first paint: that is
 * why it never stands above the clock, where it would push the button away
 * from under a finger.
 *
 * Only the newest unseen change shows; a link counts the rest. Only the
 * employee's own changes are passed in (read under RLS). Which ones are new is
 * this device's list (`lib/employee/seen`): "Ik heb het gezien" adds the one
 * shown, and so does seeing it on Vragen.
 */
export function ManagerChangeNotices({
  employeeId,
  changes,
}: {
  employeeId: string;
  changes: readonly ManagerChange[];
}) {
  const unseenAnswer = useUnseenAnswerInFrame();
  const seen = useSeenChanges(employeeId);
  // Before hydration: nothing yet.
  if (seen === undefined) return null;
  const { shown, more } = selectUnseenManagerChanges(changes, seen);
  const change = shown[0];
  if (!change) return unseenAnswer ? <NewAnswerNotice /> : null;

  const markSeen = () => {
    markChangesSeen(employeeId, [change.id]);
    markDecisionSeen(employeeId, change.decidedAt);
  };

  return (
    <section
      aria-label={t("managerChange.listLabel")}
      className="flex flex-col gap-3 px-gutter lg:px-0"
    >
      <article className="flex flex-col gap-3 rounded-card border border-line bg-card p-4 shadow-card">
        <h2 className="text-headline break-words">
          {change.authorName
            ? t("managerChange.title", { name: change.authorName })
            : t("managerChange.titleUnknown")}
        </h2>
        {change.dayLabel ? (
          <p className="text-body">
            <span className="font-bold">{t("managerChange.dayLabel")}:</span>{" "}
            {change.dayLabel}
          </p>
        ) : null}
        {change.changes.length > 0 ? (
          <ul className="flex flex-col gap-1 text-subhead text-ink-2">
            {change.changes.map((line, index) => (
              <li key={index}>
                {t("managerChange.changeLine", {
                  type: line.typeLabel,
                  was: line.was,
                  willBe: line.willBe,
                })}
              </li>
            ))}
          </ul>
        ) : null}
        {change.reason ? (
          <p className="text-body break-words">
            <span className="font-bold">{t("managerChange.reasonLabel")}:</span>{" "}
            {change.reason}
          </p>
        ) : null}
        <Link
          href={objectionHref(change) as Route}
          className={buttonClassName("secondary", "md", true)}
        >
          {t("managerChange.notRight")}
        </Link>
        <p className="text-footnote text-ink-2">{t("managerChange.notRightHint")}</p>
        <Button
          variant="plain"
          wide
          // A double click must not also close the next card, unread.
          onClick={(event) => {
            if (event.detail <= 1) markSeen();
          }}
        >
          {t("managerChange.seen")}
        </Button>
      </article>
      {more > 0 ? (
        <Link
          href="/app/vragen"
          className="focus-ring inline-flex min-h-touch-target items-center text-subhead font-bold underline pressable"
        >
          {t("managerChange.more", { count: more })}
        </Link>
      ) : null}
    </section>
  );
}
