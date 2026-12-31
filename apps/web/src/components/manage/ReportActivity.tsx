"use client";

import { useEffect } from "react";

import {
  ACTIVITY_HEADER,
  ACTIVITY_PATH,
  createActivityReporter,
} from "@/lib/security/activity-report";

/** Tells the server that somebody is really using `/manage`. Renders nothing. */
export function ReportActivity() {
  useEffect(() => {
    const report = createActivityReporter(async () => {
      const response = await fetch(ACTIVITY_PATH, {
        method: "POST",
        headers: { [ACTIVITY_HEADER]: "1" },
        cache: "no-store",
        // Too late: the proxy sends the next page to the code screen, not this call.
        redirect: "manual",
        keepalive: true,
      });
      return response.ok;
    });
    window.addEventListener("pointerdown", report, { passive: true });
    window.addEventListener("keydown", report);
    return () => {
      window.removeEventListener("pointerdown", report);
      window.removeEventListener("keydown", report);
    };
  }, []);
  return null;
}
