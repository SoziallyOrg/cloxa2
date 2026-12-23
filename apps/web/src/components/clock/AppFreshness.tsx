"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { serverReachable } from "@/lib/net/refresh";
import { isPressInFlight } from "@/lib/offline/transport";

/**
 * Keeps an open /app tab current: a tab that sat in the background (or
 * offline) refreshes when it becomes visible or the connection returns, so
 * it picks up the newest build and state. Never while a clock press is on the
 * wire, and never without a connection: that would lose the page. /manage has
 * no such component on purpose: it never reloads itself.
 */
export function AppFreshness() {
  const router = useRouter();
  useEffect(() => {
    let mounted = true;
    const refresh = async () => {
      if (isPressInFlight() || !(await serverReachable())) return;
      // A press may have started, or the page may be gone, while we asked.
      if (mounted && !isPressInFlight()) router.refresh();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const onOnline = () => void refresh();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      mounted = false;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }, [router]);
  return null;
}
