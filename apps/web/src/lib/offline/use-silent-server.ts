"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { SAVED_CLOCK_PATH } from "./browser";
import { clockLoads } from "./clock-loads";
import { isPressInFlight } from "./transport";

/** The server made this screen longer ago than that: it may be the worker's copy. */
const OLD_MS = 60_000;
const RETRY_MS = 30_000;

/**
 * Wi-Fi without internet, or a server without its database: the browser says "online"
 * and yet nothing comes in, so no "offline" event ever tells that the clock screen is
 * an old copy. True while no clock screen can be loaded and this one, made at
 * `renderedAt`, is not from just now. It keeps trying, and refreshes the screen once
 * there is an answer.
 */
export function useSilentServer(renderedAt: number): boolean {
  const router = useRouter();
  const [silentFor, setSilentFor] = useState<number | null>(null);
  // An old copy is refreshed once: on a device whose clock runs ahead, even a new
  // screen looks old.
  const caughtUp = useRef(false);

  useEffect(() => {
    let mounted = true;
    let retry: number | undefined;
    const check = async () => {
      window.clearTimeout(retry);
      if (Date.now() - renderedAt <= OLD_MS) {
        // From here on `AppFreshness` keeps it current.
        caughtUp.current = true;
        return;
      }
      if (document.visibilityState !== "visible") return;
      const answers = await clockLoads();
      if (!mounted) return;
      setSilentFor(answers ? null : renderedAt);
      if (!answers) {
        caughtUp.current = false;
        retry = window.setTimeout(() => void check(), RETRY_MS);
      } else if (!caughtUp.current && !isPressInFlight()) {
        caughtUp.current = true;
        // Opened from an error page (SAVED_CLOCK_PATH): that address keeps giving the copy.
        const { pathname, search } = window.location;
        if (pathname + search === SAVED_CLOCK_PATH) router.replace("/app");
        else router.refresh();
      }
    };
    const onVisible = () => void check();
    void check();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      mounted = false;
      window.clearTimeout(retry);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [renderedAt, router]);

  return silentFor === renderedAt;
}
