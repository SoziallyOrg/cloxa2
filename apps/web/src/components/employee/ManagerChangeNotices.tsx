"use client";

import type { ReactNode } from "react";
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

import { useSeenMarker } from "./NewAnswer";

/**
 * Klok, above the clock: what the manager changed in this person's hours (day,
 * who, reason) with one clear answer, "Klopt niet", that opens a question to
 * the manager on that day. Only the employee's own changes are passed in (read
 * under RLS). Which ones are new is this device's marker (`lib/employee/seen`);
 * "Ik heb het gezien" moves it, and so does opening Vragen. With nothing new it
 * shows `fallback` (the plain "new answer" line).
 */
export function ManagerChangeNotices({
  employeeId,
  changes,
  fallback,
}: {
  employeeId: string;
  changes: readonly ManagerChange[];
  fallback: ReactNode;
}) {
  const seen = useSeenMarker(employeeId);
  // Never before hydration: the server does not know this device's marker.
  const { shown, more } =
    seen === undefined
      ? { shown: [], more: 0 }
      : selectUnseenManagerChanges(changes, seen);

  if (shown.length === 0) return <>{fallback}</>;

  const markSeen = () => {
    const upTo = seenUpTo(shown);
    if (upTo !== null) writeSeen(employeeId, upTo);
  };

  return (
    <section
      aria-label={t("managerChange.listLabel")}
      className="flex flex-col gap-3 px-gutter pt-4 md:px-gutter-desktop"
    >
      {shown.map((change) => (
        <article
          key={change.id}
          className="flex flex-col gap-3 rounded-card border border-line bg-card p-4 shadow-card"
        >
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
            className={buttonClassName("primary", "md", true)}
          >
            {t("managerChange.notRight")}
          </Link>
          <p className="text-footnote text-ink-2">{t("managerChange.notRightHint")}</p>
        </article>
      ))}
      {more > 0 ? (
        <p className="text-subhead text-ink-2">
          {t("managerChange.more", { count: more })}
        </p>
      ) : null}
      <Button variant="secondary" wide onClick={markSeen}>
        {t("managerChange.seen")}
      </Button>
    </section>
  );
}
