"use client";

import { useCallback, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { brusselsDayKey } from "@cloxa/domain";
import type { Shift, ShiftState, WorkLocation } from "@cloxa/domain";
import { t } from "@cloxa/i18n";

import { displayedState } from "@/lib/offline/queue";
import { useShellCopy } from "@/lib/offline/use-shell-copy";
import { useSilentServer } from "@/lib/offline/use-silent-server";

import { Notice } from "../ui/Notice";
import { StatusLine } from "../ui/StatusLine";
import { OfflineBanner } from "../clock/OfflineBanner";
import type { ClockActionResult, StartChoice } from "../clock/ClockActions";
import { useClockRunner } from "../clock/use-clock-runner";
import type { PlannedDay } from "../clock/clock-face";
import { isLongOpenShift } from "../clock/klok-hero";
import { EmployeeHome, type LatestEvent, type WeekFacts } from "./EmployeeHome";

export interface EmployeeHomeContainerProps {
  /** The signed-in employee: queued actions are kept per employee. */
  employeeId: string;
  initialShiftState: ShiftState;
  initialSince: number | null;
  /** The server's "now" when it rendered, so the first client render matches it. */
  initialNow: number;
  todayShifts: readonly Shift[];
  /** Today's schedule, or `null` when nothing is planned. */
  planned?: PlannedDay | null;
  /** The site's name, only when the person has more than one. */
  siteName?: string | null;
  week?: WeekFacts | null;
  latest?: readonly LatestEvent[];
  /** The employee's site to clock at, once chosen (`SitePicker` handles `null`). */
  siteId: string;
  /**
   * Telework is on (ADR 008): instead of "Start werk" the screen asks "Waar
   * werk je vandaag?" with one button per answer, the last answer on this
   * device filled in. The answer comes first; progress shows after it.
   */
  askWorkLocation?: boolean;
  /** Start of an open shift from an earlier day ("vrijdag 3 dec. 08:00"), if any. */
  earlierOpenShiftSince?: string | null;
  /** What is new from the manager, shown under the clock (`ManagerChangeNotices`). */
  news?: ReactNode;
}

const LOCATION_KEY = "cloxa.workLocation";

/** The last answer on this device, per employee (a shared phone keeps them apart). */
function rememberedLocation(employeeId: string): WorkLocation {
  try {
    return window.localStorage.getItem(`${LOCATION_KEY}.${employeeId}`) === "home"
      ? "home"
      : "site";
  } catch {
    return "site";
  }
}

const noRememberedOnServer = (): WorkLocation => "site";
const subscribeNothing = () => () => {};

function rememberLocation(employeeId: string, location: WorkLocation): void {
  try {
    window.localStorage.setItem(`${LOCATION_KEY}.${employeeId}`, location);
  } catch {
    // Private mode or storage full: the question just starts at "Op de werkplek".
  }
}

/**
 * Owns everything `/app`'s server component can't: the offline banner and
 * the clock buttons, on top of `useClockRunner` (tick, queue, idempotency
 * keys), which the clock bar shares.
 */
export function EmployeeHomeContainer({
  employeeId,
  initialShiftState,
  initialSince,
  initialNow,
  todayShifts,
  planned = null,
  siteName = null,
  week = null,
  latest = [],
  siteId,
  askWorkLocation = false,
  earlierOpenShiftSince = null,
  news,
}: EmployeeHomeContainerProps) {
  const router = useRouter();
  const {
    now,
    online,
    queue,
    error,
    setError,
    messages,
    setMessages,
    run,
    lastEventIdRef,
  } = useClockRunner({ employeeId, siteId, initialNow });
  // What has to be right on the copy that opens without internet.
  useShellCopy(
    JSON.stringify([
      employeeId,
      siteId,
      askWorkLocation,
      brusselsDayKey(initialNow),
      initialShiftState,
      initialSince,
      todayShifts,
      planned,
    ]),
    initialNow,
  );
  const silent = useSilentServer(initialNow);
  const disconnected = !online || silent;
  // Read on the client only; the server (and hydration) assume "Op de werkplek".
  const preferred = useSyncExternalStore(
    subscribeNothing,
    () => rememberedLocation(employeeId),
    noRememberedOnServer,
  );

  const startAt = useCallback(
    async (location: WorkLocation): Promise<ClockActionResult> => {
      rememberLocation(employeeId, location);
      return run("clock_in", location);
    },
    [employeeId, run],
  );

  // Always "Op de werkplek" first, then "Thuis": the order never follows the last answer.
  const startChoices: readonly StartChoice[] | undefined = askWorkLocation
    ? [
        {
          key: "site",
          label: t("modules.telework.startSite"),
          onSelect: () => startAt("site"),
          preferred: preferred === "site",
        },
        {
          key: "home",
          label: t("modules.telework.startHome"),
          onSelect: () => startAt("home"),
          preferred: preferred === "home",
        },
      ]
    : undefined;

  const displayed = displayedState(
    { state: initialShiftState, since: initialSince },
    queue.pending,
  );

  const shownNow = Math.max(now, initialNow);
  const forgotten = isLongOpenShift(displayed.state, displayed.since, shownNow);
  // The wizard opens on the shift's day and start, as "Klopt er iets niet?" does.
  const shiftQuery =
    displayed.since !== null
      ? `datum=${brusselsDayKey(displayed.since)}&dienst=${encodeURIComponent(new Date(displayed.since).toISOString())}`
      : null;

  /** Stop now (live), then ask for the real end time on exactly that event. */
  const stopForgotten = useCallback(async (): Promise<ClockActionResult> => {
    const result = await run("clock_out");
    // Queued (offline): there is no event to adjust yet; say what comes next.
    if (result === "queued") {
      setMessages((current) => [
        ...current,
        { tone: "info", key: "offline.forgottenQueued", values: {} },
      ]);
    }
    if (typeof result === "object" && shiftQuery !== null) {
      const target = lastEventIdRef.current;
      router.push(
        `/app/vragen/nieuw?${shiftQuery}${target ? `&target=${encodeURIComponent(target)}` : ""}`,
      );
    }
    return result;
  }, [run, shiftQuery, lastEventIdRef, router, setMessages]);

  return (
    <>
      <EmployeeHome
        shiftState={displayed.state}
        since={displayed.since}
        // A refresh brings a newer server "now"; never show time before it.
        now={shownNow}
        todayShifts={todayShifts}
        pending={queue.pending}
        planned={planned}
        siteName={siteName}
        week={week}
        latest={latest}
        news={news}
        actionsDisabled={!online && !queue.supported}
        onStartWork={() => run("clock_in")}
        {...(startChoices ? { startChoices } : {})}
        onStopWork={() => run("clock_out")}
        onForgottenStop={stopForgotten}
        onStartBreak={() => run("break_start")}
        onStopBreak={() => run("break_end")}
        notice={
          disconnected ||
          queue.pending.length > 0 ||
          messages.length > 0 ||
          (earlierOpenShiftSince !== null && !forgotten) ? (
            <>
              {earlierOpenShiftSince !== null && !forgotten ? (
                <Notice tone="info" autoFocus={false}>
                  {t("offline.oldOpenShift", { since: earlierOpenShiftSince })}{" "}
                  {displayed.state === "on_break" ? (
                    t("offline.oldOpenShiftBreak")
                  ) : (
                    <Link
                      href={
                        shiftQuery
                          ? `/app/vragen/nieuw?${shiftQuery}`
                          : "/app/vragen/nieuw"
                      }
                      className="focus-ring inline-flex min-h-touch-target items-center font-semibold underline pressable"
                    >
                      {t("offline.oldOpenShiftLink")}
                    </Link>
                  )}
                </Notice>
              ) : null}
              {disconnected ? (
                <OfflineBanner
                  queueing={queue.supported}
                  silent={online}
                  updatedAt={initialNow}
                  now={shownNow}
                />
              ) : null}
              {queue.pending.length > 0 ? (
                <div>
                  <StatusLine tone="attention" label={t("offline.notSent")} size="sm" />
                </div>
              ) : null}
              {messages.map((message, index) => (
                <Notice
                  key={`${message.key}-${index}`}
                  tone={message.tone}
                  onDismiss={() =>
                    setMessages((current) => current.filter((_, i) => i !== index))
                  }
                >
                  {t(message.key, message.values)}
                </Notice>
              ))}
            </>
          ) : null
        }
        error={
          error ? (
            <Notice tone="error" onDismiss={() => setError(null)}>
              {error}
            </Notice>
          ) : null
        }
      />
    </>
  );
}
