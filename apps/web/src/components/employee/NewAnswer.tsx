"use client";

import { useEffect, useSyncExternalStore } from "react";

import { t } from "@cloxa/i18n";

import { hasUnseenAnswer, readSeen, SEEN_EVENT, writeSeen } from "@/lib/employee/seen";

import { Notice } from "../ui/Notice";

function subscribe(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(SEEN_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(SEEN_EVENT, onChange);
  };
}

/**
 * Is there a decision this device has not looked at yet? Never true on the
 * server or before hydration, so nothing flashes.
 */
export function useUnseenAnswer(
  employeeId: string,
  latestDecidedAt: string | null,
): boolean {
  const seen = useSeenMarker(employeeId);
  return seen !== undefined && hasUnseenAnswer(latestDecidedAt, seen);
}

/**
 * This device's "seen up to" marker: `undefined` on the server and before
 * hydration (nothing flashes), `null` when nothing was seen here yet.
 */
export function useSeenMarker(employeeId: string): string | null | undefined {
  return useSyncExternalStore(
    subscribe,
    () => readSeen(employeeId),
    () => undefined,
  );
}

/** One line on Klok, no action: the Vragen tab already carries the dot. */
export function NewAnswerNotice() {
  return (
    <div className="px-gutter pt-4 md:px-gutter-desktop">
      <Notice tone="info" autoFocus={false}>
        {t("questions.newAnswerNotice")}
      </Notice>
    </div>
  );
}

/** On the Vragen page: everything decided so far counts as seen on this device. */
export function MarkAnswersSeen({
  employeeId,
  latestDecidedAt,
}: {
  employeeId: string;
  latestDecidedAt: string | null;
}) {
  useEffect(() => {
    if (latestDecidedAt !== null) writeSeen(employeeId, latestDecidedAt);
  }, [employeeId, latestDecidedAt]);
  return null;
}
