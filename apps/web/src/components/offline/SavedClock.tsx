"use client";

import { useEffect, useState } from "react";

import { t } from "@cloxa/i18n";

import { buttonClassName } from "@/components/ui/Button";
import { hasShellCopy, SAVED_CLOCK_PATH } from "@/lib/offline/browser";

/**
 * On an error page of `/app`: the way to the clock screen kept on this device. A press
 * there waits on the device until Cloxa answers again. Shows nothing without a copy.
 */
export function SavedClock() {
  const [kept, setKept] = useState(false);
  useEffect(() => {
    let mounted = true;
    void hasShellCopy().then((found) => {
      if (mounted) setKept(found);
    });
    return () => {
      mounted = false;
    };
  }, []);

  if (!kept) return null;
  return (
    <div className="mt-6 flex max-w-sm flex-col items-center gap-3">
      <p className="text-body text-ink-2">{t("errors.savedClockBody")}</p>
      {/* A plain <a>: only a full page load goes past the worker that keeps the copy. */}
      <a href={SAVED_CLOCK_PATH} className={buttonClassName("secondary")}>
        {t("errors.savedClock")}
      </a>
    </div>
  );
}
