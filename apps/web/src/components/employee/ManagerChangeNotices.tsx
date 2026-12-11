"use client";

import Link from "next/link";
import type { Route } from "next";

import { t } from "@cloxa/i18n";

import {
  objectionHref,
  seenUpTo,
  selectUnseenManagerChanges,
  type ManagerChange,
} from "@/lib/employee/manager-changes";
import { writeSeen } from "@/lib/employee/seen";

import { Button, buttonClassName } from "../ui/Button";
import { PUSH } from "../ui/transitions";

import { NewAnswerNotice, useSeenMarker, useUnseenAnswerInFrame } from "./NewAnswer";

/**
 * Klok, above the clock: what the manager changed in this person's hours (day,
 * who, reason) with "Klopt niet", which opens the question that undoes it (the
 * clock stays the main action, so the button is secondary). Only the newest
 * unseen change shows; a link counts the rest. Only the employee's own changes
 * are passed in (read under RLS). Which ones are new is this device's marker
 * (`lib/employee/seen`); "Ik heb het gezien" moves it, and so does opening
 * Vragen. With nothing new it shows the plain "new answer" line, if one is due.
 */
export function ManagerChangeNotices({
  employeeId,
  changes,
}: {
  employeeId: string;
  changes: readonly ManagerChange[];
}) {
  const seen = useSeenMarker(employeeId);
  const unseenAnswer = useUnseenAnswerInFrame();
  // Never before hydration: the server does not know this device's marker.
  const { shown, more } =
    seen === undefined
      ? { shown: [], more: 0 }
      : selectUnseenManagerChanges(changes, seen);
  const change = shown[0];

  if (!change) return unseenAnswer ? <NewAnswerNotice /> : null;

  const markSeen = () => {
    const upTo = seenUpTo(shown);
    if (upTo !== null) writeSeen(employeeId, upTo);
  };

  return (
    <section
      aria-label={t("managerChange.listLabel")}
      className="flex flex-col gap-3 px-gutter pt-4 md:px-gutter-desktop"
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
          transitionTypes={PUSH}
          className={buttonClassName("secondary", "md", true)}
        >
          {t("managerChange.notRight")}
        </Link>
        <p className="text-footnote text-ink-2">{t("managerChange.notRightHint")}</p>
        <Button variant="plain" wide onClick={markSeen}>
          {t("managerChange.seen")}
        </Button>
      </article>
      {more > 0 ? (
        <Link
          href="/app/vragen"
          transitionTypes={PUSH}
          className="focus-ring inline-flex min-h-touch-target items-center text-subhead font-bold underline"
        >
          {t("managerChange.more", { count: more })}
        </Link>
      ) : null}
    </section>
  );
}
