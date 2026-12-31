"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";

import { formatBrusselsTime, t } from "@cloxa/i18n";

import { IDLE_TIMEOUT_SECONDS } from "@/lib/auth/mfa";
import { serverReachable } from "@/lib/net/refresh";

import {
  createHoldUp,
  isBusyWithForm,
  startVisibleRefresh,
} from "../manage/visible-refresh";
import { cx } from "./cx";

export interface RefreshButtonProps {
  /**
   * When the server read this data. It travels with the page, so going back to
   * a page from twenty minutes ago says so. Left out while loading.
   */
  updatedAt?: number | undefined;
  /** Also refresh by itself this often while the tab is visible (Vandaag). */
  autoIntervalMs?: number | undefined;
  className?: string;
}

/**
 * "Vernieuwen" with the time the data was read, in a page header. Replaces
 * pull-to-refresh: nothing moves, the button reloads the server data
 * (`router.refresh()`) and the time says how fresh the page is. Without a
 * connection the page stays as it is and the text says so.
 */
export function RefreshButton({
  updatedAt,
  autoIntervalMs,
  className,
}: RefreshButtonProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [offline, setOffline] = useState(false);

  const refresh = () =>
    startTransition(async () => {
      const reachable = await serverReachable();
      startTransition(() => {
        setOffline(!reachable);
        if (reachable) router.refresh();
      });
    });

  useEffect(() => {
    if (autoIntervalMs === undefined) return;
    // Never past the idle limit: from then on the server has to be able to ask for the
    // code again, also with a panel open on a tablet that was left behind.
    const heldUp = createHoldUp(isBusyWithForm, IDLE_TIMEOUT_SECONDS * 1000);
    const auto = async () => {
      if (heldUp()) return;
      const reachable = await serverReachable();
      startTransition(() => {
        setOffline(!reachable);
        if (reachable) router.refresh();
      });
    };
    const run = () => void auto();
    const stop = startVisibleRefresh(document, run, autoIntervalMs);
    window.addEventListener("online", run);
    return () => {
      stop();
      window.removeEventListener("online", run);
    };
  }, [router, autoIntervalMs]);

  const time = updatedAt === undefined ? null : formatBrusselsTime(new Date(updatedAt));

  return (
    // Beside the subtitle (from 768px) the 48px target overlaps the space around
    // that line instead of making the header taller.
    <div
      className={cx(
        "flex flex-wrap items-center gap-x-3 gap-y-1 md:-my-3.5",
        className,
      )}
    >
      <button
        type="button"
        // Not `disabled`: the button would lose the focus every time it is used.
        aria-disabled={pending || undefined}
        aria-busy={pending || undefined}
        onClick={pending ? undefined : refresh}
        className="group -ml-3 inline-flex min-h-touch-target items-center text-body font-semibold text-forest pressable outline-none aria-disabled:opacity-60 md:text-subhead"
      >
        {/* The hover and focus box hugs the words: the 48px target reaches over the
            title above it, and a box that size would cover the title. */}
        <span className="inline-flex items-center gap-2 rounded-[10px] px-3 py-1.5 outline-offset-0 outline-forest group-hover:bg-fill group-focus-visible:outline-2 md:py-0.5">
          <RefreshCw
            aria-hidden="true"
            className={cx(
              "size-5 md:size-4",
              pending && "motion-safe:animate-activity",
            )}
            strokeWidth={2.25}
          />
          {t("ui.refresh")}
        </span>
      </button>
      {/* Not a live region: Vandaag refreshes every minute, and announcing that
          each time would drown out the page for screen-reader users. */}
      <p className="min-h-5 text-subhead text-ink-2">
        {pending
          ? t("ui.refreshing")
          : offline
            ? time
              ? t("ui.updatedOffline", { time })
              : t("ui.offline")
            : time
              ? t("ui.updatedAt", { time })
              : ""}
      </p>
    </div>
  );
}
