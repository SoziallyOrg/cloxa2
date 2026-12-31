"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

import { refreshWhenReachable } from "@/lib/net/refresh";

import { startVisibleRefresh } from "./visible-refresh";

const DEFAULT_INTERVAL_MS = 60_000;

/**
 * Refreshes the current server component tree every 60s so Vandaag stays
 * live, but only while the tab is visible: a manager with Vandaag open in a
 * background tab all day sends no requests. Coming back refreshes at once.
 * `router.refresh()` issues a GET with an `RSC` header, which
 * `lib/security/request-kind.ts` already treats as a non-activity prefetch,
 * so this does not keep the manager's idle timeout alive.
 */
export function AutoRefresh({
  intervalMs = DEFAULT_INTERVAL_MS,
}: {
  intervalMs?: number;
}) {
  const router = useRouter();

  useEffect(
    () =>
      startVisibleRefresh(
        document,
        () => void refreshWhenReachable(router),
        intervalMs,
      ),
    [router, intervalMs],
  );

  return null;
}
