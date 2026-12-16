"use client";

import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";

import { formatBrusselsTime, t } from "@cloxa/i18n";

import { startVisibleRefresh } from "../manage/visible-refresh";
import { cx } from "./cx";

/**
 * The time of the last fetch lives in a tiny per-button store, so it can be
 * written from an effect without `setState`, and reads as "unknown" while
 * server-rendering (the server and the first client render match).
 */
function createUpdatedStore() {
  let value: number | null = null;
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    get: () => value,
    set(next: number) {
      value = next;
      for (const listener of listeners) listener();
    },
  };
}

export interface RefreshButtonProps {
  /** Also refresh by itself this often while the tab is visible (Vandaag). */
  autoIntervalMs?: number;
  className?: string;
}

/**
 * "Vernieuwen" with the time the data was last fetched, in a page header.
 * Replaces pull-to-refresh: nothing moves, the button reloads the server data
 * (`router.refresh()`) and the time says how fresh the page is.
 */
export function RefreshButton({ autoIntervalMs, className }: RefreshButtonProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [store] = useState(createUpdatedStore);
  const updatedAt = useSyncExternalStore(store.subscribe, store.get, () => null);

  // Mount, and the end of every refresh (also the automatic ones).
  useEffect(() => {
    if (!pending) store.set(Date.now());
  }, [pending, store]);

  useEffect(() => {
    if (autoIntervalMs === undefined) return;
    return startVisibleRefresh(
      document,
      () => startTransition(() => router.refresh()),
      autoIntervalMs,
    );
  }, [router, autoIntervalMs]);

  return (
    <div className={cx("flex flex-wrap items-center gap-x-3 gap-y-1", className)}>
      <button
        type="button"
        disabled={pending}
        aria-busy={pending || undefined}
        onClick={() => startTransition(() => router.refresh())}
        className="focus-ring -ml-3 inline-flex min-h-touch-target items-center gap-2 rounded-control px-3 text-body font-semibold text-forest disabled:opacity-60"
      >
        <RefreshCw aria-hidden="true" className="size-5" strokeWidth={2.25} />
        {t("ui.refresh")}
      </button>
      {/* Not a live region: Vandaag refreshes every minute, and announcing that
          each time would drown out the page for screen-reader users. */}
      <p className="min-h-5 text-subhead text-ink-2">
        {pending
          ? t("ui.refreshing")
          : updatedAt !== null
            ? t("ui.updatedAt", { time: formatBrusselsTime(new Date(updatedAt)) })
            : ""}
      </p>
    </div>
  );
}
