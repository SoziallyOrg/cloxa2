"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { isPressInFlight } from "@/lib/offline/transport";

/**
 * Keeps an open /app tab current: a tab that sat in the background (or
 * offline) refreshes when it becomes visible or the connection returns, so
 * it picks up the newest build and state. Never while a clock press is on the
 * wire. /manage has no such component on purpose: it never reloads itself.
 */
export function AppFreshness() {
  const router = useRouter();
  useEffect(() => {
    const refresh = () => {
      if (isPressInFlight()) return;
      router.refresh();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", refresh);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", refresh);
    };
  }, [router]);
  return null;
}
