"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { clockLoads } from "@/lib/offline/clock-loads";
import { isPressInFlight } from "@/lib/offline/transport";

import { createHoldUp, isBusyWithForm } from "../manage/visible-refresh";

/** The same pace as the manager's Vandaag. */
const REFRESH_MS = 60_000;
const HOLD_UP_LIMIT_MS = 30 * 60_000;

/**
 * Keeps an open /app tab current: a tab that sat in the background (or
 * offline) refreshes when it becomes visible or the connection returns, so
 * it picks up the newest build and state. Never while a clock press is on the
 * wire, and never while the clock screen would not load (no connection, or a server
 * whose database is away): that would lose the page. While it is on
 * screen it also looks every minute, so a manager's answer arrives by itself; that
 * one waits for an open panel or a field that is being filled in. /manage has no such
 * component on purpose: only Vandaag refreshes itself.
 */
export function AppFreshness() {
  const router = useRouter();
  useEffect(() => {
    let mounted = true;
    // One question at a time: during an outage each can take half a minute.
    let asking = false;
    const refresh = async () => {
      if (asking || isPressInFlight()) return;
      asking = true;
      const loads = await clockLoads().finally(() => (asking = false));
      if (!loads) return;
      // A press may have started, or the page may be gone, while we asked.
      if (mounted && !isPressInFlight()) router.refresh();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const onOnline = () => void refresh();
    const heldUp = createHoldUp(isBusyWithForm, HOLD_UP_LIMIT_MS);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && !heldUp()) void refresh();
    }, REFRESH_MS);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      mounted = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }, [router]);
  return null;
}
