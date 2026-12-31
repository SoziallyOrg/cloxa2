"use client";

import { useEffect, useRef } from "react";

import { t } from "@cloxa/i18n";

import { KioskShell } from "@/components/kiosk/KioskShell";
import { ErrorView } from "@/components/ui/ErrorView";
import { nextFailureCount, retryDelayMs } from "@/lib/kiosk/retry";

// The boundary remounts after every failed retry, so the count lives here.
let history = { failures: -1, at: 0 };

/**
 * The tablet failed to load (a Wi-Fi blip, say): it retries by itself with a
 * growing wait, so nobody has to walk over and tap. The button stays for a
 * quick manual retry (nothing is lost).
 */
export default function KioskError({ retry }: { error: Error; retry: () => void }) {
  const retryRef = useRef(retry);
  useEffect(() => {
    retryRef.current = retry;
  }, [retry]);
  // Once per mount: a new `retry` identity must not restart the wait.
  useEffect(() => {
    const now = Date.now();
    history = { failures: nextFailureCount(history, now), at: now };
    const id = window.setTimeout(
      () => retryRef.current(),
      retryDelayMs(history.failures),
    );
    return () => window.clearTimeout(id);
  }, []);

  return (
    <KioskShell>
      <ErrorView onRetry={retry} body={t("errors.genericBodyEmployee")} />
    </KioskShell>
  );
}
