"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import type { ClockInput } from "@cloxa/db";
import type { WorkLocation } from "@cloxa/domain";
import { t } from "@cloxa/i18n";

import { clockAction, syncOfflineClockAction } from "@/app/app/actions";
import {
  isTransientClockError,
  mapClockError,
  type ClockErrorKey,
} from "@/lib/clock/errors";
import { staleMessage, messageFor, type OfflineMessage } from "@/lib/offline/outcome";
import type { QueueEntry, SyncReport } from "@/lib/offline/queue";
import {
  CLOCK_TIMEOUT_MS,
  reloadOncePerMinute,
  STALE_RELOAD_DELAY_MS,
  TIMED_OUT,
  trackPress,
  withTimeout,
} from "@/lib/offline/transport";
import { useOfflineQueue } from "@/lib/offline/use-offline-queue";

import type { ClockActionResult } from "./ClockActions";

const TICK_MS = 30_000;

function subscribeOnline(onChange: () => void): () => void {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}
const isOnline = () => navigator.onLine;
// The server can't know (Node even has a `navigator` whose `onLine` is
// undefined), so it renders online; the client corrects after hydration.
const assumeOnline = () => true;

const sendQueued = (entry: QueueEntry) =>
  syncOfflineClockAction({
    type: entry.type,
    idempotencyKey: entry.idempotencyKey,
    siteId: entry.siteId,
    capturedAt: entry.capturedAt,
    ...(entry.workLocation ? { workLocation: entry.workLocation } : {}),
  });

/**
 * The clock actions of the Klok screen and of the clock bar: one place for
 * the live 30s tick, the offline queue and the idempotency keys. The key for
 * each action kind is minted on first press and reused on retry (and for the
 * queued copy), so a flaky network never double-clocks someone.
 */
export function useClockRunner({
  employeeId,
  siteId,
  initialNow,
}: {
  employeeId: string;
  siteId: string;
  /** The server's "now" when it rendered, so the first client render matches it. */
  initialNow: number;
}) {
  const [now, setNow] = useState(initialNow);
  const online = useSyncExternalStore(subscribeOnline, isOnline, assumeOnline);
  const [error, setError] = useState<string | null>(null);
  const [messages, setMessages] = useState<readonly OfflineMessage[]>([]);
  const keysRef = useRef<Partial<Record<ClockInput["type"], string>>>({});
  // The event the last live (not queued) press recorded: the forgotten
  // clock-out flow adjusts exactly that one.
  const lastEventIdRef = useRef<string | null>(null);

  const onReport = useCallback((report: SyncReport) => {
    const next = [
      ...report.dropped.map(staleMessage),
      ...report.settled
        .map(({ entry, result }) => messageFor(entry, result))
        .filter((message): message is OfflineMessage => message !== null),
    ];
    if (next.length > 0) setMessages((current) => [...current, ...next]);
  }, []);

  const queue = useOfflineQueue(employeeId, sendQueued, onReport);

  useEffect(() => {
    // The server's "now" can be old by the time the page hydrates (or after a
    // reload from cache): correct it once, then tick.
    const first = window.setTimeout(() => setNow(Date.now()), 0);
    const id = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(id);
    };
  }, []);

  const run = useCallback(
    async (
      type: ClockInput["type"],
      workLocation?: WorkLocation,
    ): Promise<ClockActionResult> => {
      // The press itself is the fact; the queue sends this time later.
      const capturedAt = new Date().toISOString();
      const key = keysRef.current[type] ?? crypto.randomUUID();
      keysRef.current[type] = key;

      const keepOnDevice = async (): Promise<ClockActionResult> => {
        const stored = await queue.enqueue({
          type,
          idempotencyKey: key,
          siteId,
          capturedAt,
          ...(workLocation ? { workLocation } : {}),
        });
        if (!stored) {
          setError(t("offline.saveFailed"));
          return false;
        }
        delete keysRef.current[type];
        setError(null);
        if (navigator.onLine) void queue.sync();
        return "queued";
      };

      if (!online && !queue.supported) {
        // Only a race between the offline event and a click: the buttons
        // are disabled in this case.
        setError(t("clockErrors.network"));
        return false;
      }
      // Earlier actions still queued go first, so this one waits behind them.
      if (queue.supported && (!online || queue.pending.length > 0)) {
        return keepOnDevice();
      }

      let errorKey: ClockErrorKey;
      try {
        // Any throw, a hung call or a transport failure leaves the press
        // unanswered: it stays on the device under the same key. A late
        // answer after the timeout is ignored; the sync replays idempotently.
        const result = await withTimeout(
          trackPress(() =>
            clockAction({
              type,
              idempotencyKey: key,
              siteId,
              ...(workLocation ? { workLocation } : {}),
            }),
          ),
          CLOCK_TIMEOUT_MS,
        );
        if (result === TIMED_OUT) {
          errorKey = "clockErrors.unavailable";
        } else if (result.ok) {
          lastEventIdRef.current = result.eventId;
          delete keysRef.current[type];
          setError(null);
          return { recordedAt: result.serverAt };
        } else {
          errorKey = result.errorKey;
        }
      } catch (caught) {
        // Business refusals are returned, never thrown: whatever throws here
        // (TypeError, Next's "unexpected response" Error on a 502, ...) is
        // transport, so the press stays on the device.
        const mapped = mapClockError(caught);
        errorKey =
          mapped === "clockErrors.generic" ? "clockErrors.unavailable" : mapped;
      }

      if (isTransientClockError(errorKey) && queue.supported) {
        const outcome = await keepOnDevice();
        // A tab from before a deploy can't clock: the press is safe, so
        // fetch the new build (at most once a minute).
        if (outcome === "queued" && errorKey === "clockErrors.staleBuild") {
          window.setTimeout(reloadOncePerMinute, STALE_RELOAD_DELAY_MS);
        }
        return outcome;
      }
      // Nothing was stored (no queue here), so don't say it will be sent later.
      if (errorKey === "clockErrors.staleBuild") setError(t("errors.appUpdated"));
      else if (errorKey === "clockErrors.unavailable")
        setError(t("clockErrors.network"));
      else setError(t(errorKey));
      return false;
    },
    [online, queue, siteId],
  );

  return {
    now,
    online,
    queue,
    error,
    setError,
    messages,
    setMessages,
    run,
    lastEventIdRef,
  };
}
