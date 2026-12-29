"use client";

import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";

import {
  formatBrusselsLongDay,
  formatBrusselsTime,
  t,
  type CatalogKey,
} from "@cloxa/i18n";

import {
  kioskClockAction,
  kioskVisitAction,
  type KioskActionResult,
  type KioskVisitResult,
} from "@/app/kiosk/actions";
import { classifyActionError, withActionTimeout } from "@/lib/kiosk/action-error";
import { kioskErrorView, type KioskErrorView } from "@/lib/kiosk/error-view";
import { refreshWhenReachable } from "@/lib/net/refresh";
import {
  firstName,
  IDLE_PHASE,
  kioskReducer,
  returnDelayMs,
  type KioskClockType,
  type KioskPerson,
} from "@/lib/kiosk/machine";

import { ClockActions, type ClockSurface } from "../clock/ClockActions";
import { formatBarTime } from "../clock/clock-bar";
import { cx } from "../ui/cx";
import { Notice } from "../ui/Notice";
import { Button } from "../ui/Button";
import { KioskDayPanel, KioskNoticeCard } from "./KioskDayPanel";
import { KioskHome, type KioskEmployee } from "./KioskHome";
import type { KioskPlace } from "./KioskTop";
import { useServerClock } from "./use-server-clock";

export interface KioskScreenProps {
  place: KioskPlace;
  /** The server's clock when it made the page. */
  serverNow: number;
  employees: readonly (KioskEmployee & { hasPin: boolean })[];
}

const DONE_KEY: Record<KioskClockType, CatalogKey> = {
  clock_in: "kiosk.doneClockIn",
  clock_out: "kiosk.doneClockOut",
  break_start: "kiosk.doneBreakStart",
  break_end: "kiosk.doneBreakEnd",
};

/** The confirmation is a full colour block, like the status: forest working, amber pause, grey stopped. */
const DONE_TONE: Record<
  KioskClockType,
  { block: string; check: string; button: "action" | "primary" }
> = {
  clock_in: {
    block: "on-forest bg-forest text-white",
    check: "bg-lime text-forest-deep",
    button: "action",
  },
  break_end: {
    block: "on-forest bg-forest text-white",
    check: "bg-lime text-forest-deep",
    button: "action",
  },
  break_start: {
    block: "bg-break text-break-ink",
    check: "bg-forest text-white",
    button: "primary",
  },
  clock_out: {
    block: "bg-idle text-ink",
    check: "bg-forest text-white",
    button: "primary",
  },
};

/** Who is working, new names and a lifted pause show up without anyone touching the tablet. */
const IDLE_REFRESH_MS = 60_000;

function errorText(view: KioskErrorView): string {
  return t(view.key, view.values);
}

type KioskFailure = Extract<KioskActionResult, { ok: false }>;

function refusal(error: string): KioskFailure {
  return { ok: false, error, triesLeft: null, retryAfterSeconds: null };
}

function sessionStore(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * A thrown action call as a refusal, or null when the page reloads instead:
 * after a deploy the tablet's old build calls actions the server no longer
 * knows, and only a full page load fixes that.
 */
function thrownAsRefusal(error: unknown): KioskFailure | null {
  const failure = classifyActionError(error, {
    now: Date.now(),
    online: navigator.onLine,
    storage: sessionStore(),
  });
  if (failure === "reload") {
    window.location.reload();
    return null;
  }
  return refusal(failure === "network" ? "network" : "generic");
}

// `online`/`offline` are hints only: `onLine === true` does not prove the
// server is reachable, so the notice also follows the last failed call.
function subscribeOnline(onChange: () => void): () => void {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}
const browserOnline = () => navigator.onLine;
const serverOnline = () => true;

/** The one number to see from a step away, in the middle of the status colour. */
function BigFigure({ value, children }: { value: string; children: ReactNode }) {
  return (
    <p>
      <span className="block text-[88px] leading-none font-extrabold tracking-[-0.05em] tabular-nums lg:text-[120px]">
        {value}
      </span>
      <span className="text-title-3 font-normal">{children}</span>
    </p>
  );
}

/**
 * The shared tablet: name tiles, PIN pad, the right big action, then a short
 * confirmation. Returns to the tiles 5 seconds after a confirmation and 30
 * seconds after the last touch anywhere else. Hours only after the PIN, and only
 * if this tablet may show them (the server decides both).
 */
export function KioskScreen({ place, serverNow, employees }: KioskScreenProps) {
  const router = useRouter();
  const now = useServerClock(serverNow);
  const [phase, dispatch] = useReducer(kioskReducer, IDLE_PHASE);
  const [touches, setTouches] = useState(0);
  // One idempotency key per (employee, action) within one PIN visit, kept until
  // it succeeds, so a retry after a network error never records the event twice.
  const pendingKey = useRef<{
    employeeId: string;
    type: KioskClockType;
    key: string;
  } | null>(null);
  // Only the newest call may change the screen or the key; an older answer
  // (after "Terug" and someone else's PIN) is dropped.
  const latestRequest = useRef(0);

  const online = useSyncExternalStore(subscribeOnline, browserOnline, serverOnline);
  // The last call failed for lack of connection. Cleared by the next answer
  // or a fresh roster from the server (a refresh that got through).
  const [networkFailed, setNetworkFailed] = useState(false);
  const [roster, setRoster] = useState(employees);
  if (roster !== employees) {
    setRoster(employees);
    setNetworkFailed(false);
  }

  useEffect(() => {
    const touched = () => setTouches((count) => count + 1);
    window.addEventListener("pointerdown", touched);
    window.addEventListener("keydown", touched);
    return () => {
      window.removeEventListener("pointerdown", touched);
      window.removeEventListener("keydown", touched);
    };
  }, []);

  // A touch restarts the inactivity timer, but never extends the confirmation
  // or the wait for an answer.
  const busy = (phase.kind === "pin" || phase.kind === "action") && phase.busy;
  const timerReset = phase.kind === "done" || busy ? 0 : touches;
  useEffect(() => {
    const delay = returnDelayMs(phase);
    if (delay === null) return;
    const id = window.setTimeout(() => dispatch({ type: "timeout" }), delay);
    return () => window.clearTimeout(id);
  }, [phase, timerReset]);

  useEffect(() => {
    if (phase.kind !== "idle") return;
    // No connection: keep the roster on screen and try again at the next tick (a
    // failed refresh would end on the browser's own error page, for good).
    const id = window.setInterval(
      () => void refreshWhenReachable(router),
      IDLE_REFRESH_MS,
    );
    return () => window.clearInterval(id);
  }, [phase.kind, router]);

  // Back online: check with the server. A roster that arrives clears the notice.
  useEffect(() => {
    const check = () => void refreshWhenReachable(router);
    window.addEventListener("online", check);
    return () => window.removeEventListener("online", check);
  }, [router]);

  const fail = useCallback(
    (employeeId: string, result: KioskFailure) => {
      const view = kioskErrorView(result.error, result.triesLeft);
      dispatch({ type: "failed", employeeId, error: view });
      if (result.error === "network") {
        setNetworkFailed(true);
        // A deploy or a server restart may be the cause: a refresh picks up the
        // new build. Offline it would only wait, so skip it then.
        void refreshWhenReachable(router);
      }
      // The action already forgot the secret; the page shows the pairing screen.
      if (view.unpaired) router.refresh();
    },
    [router],
  );

  async function submitPin(employeeId: string, pin: string) {
    const request = ++latestRequest.current;
    dispatch({ type: "submitPin" });
    let result: KioskVisitResult | null;
    try {
      result = await withActionTimeout(kioskVisitAction({ employeeId, pin }));
    } catch (error) {
      result = thrownAsRefusal(error);
    }
    if (result === null || request !== latestRequest.current) return;
    if (!result.ok) {
      fail(employeeId, result);
      return;
    }
    // Each PIN check starts a fresh key. A key left from an earlier visit whose
    // answer got lost would make this visit replay that old event instead of
    // recording a new one. Retries on this action screen keep their key.
    pendingKey.current = null;
    setNetworkFailed(false);
    dispatch({
      type: "statusOk",
      employeeId,
      pin,
      state: result.state,
      day: result.day ?? null,
    });
  }

  async function clock(type: KioskClockType): Promise<boolean> {
    if (phase.kind !== "action") return false;
    const employeeId = phase.person.id;
    const previous = pendingKey.current;
    const key =
      previous?.employeeId === employeeId && previous.type === type
        ? previous.key
        : crypto.randomUUID();
    pendingKey.current = { employeeId, type, key };

    const request = ++latestRequest.current;
    dispatch({ type: "submitAction" });
    let result: KioskActionResult | null;
    try {
      // On a timeout the key stays: the retry returns the event if the slow
      // call recorded it after all, instead of recording it twice.
      result = await withActionTimeout(
        kioskClockAction({
          employeeId,
          pin: phase.pin,
          type,
          idempotencyKey: key,
        }),
      );
    } catch (error) {
      result = thrownAsRefusal(error);
    }
    if (result === null || request !== latestRequest.current) return false;
    if (!result.ok) {
      fail(employeeId, result);
      return false;
    }
    pendingKey.current = null;
    setNetworkFailed(false);
    const at = result.occurredAt === null ? new Date() : new Date(result.occurredAt);
    dispatch({
      type: "clockOk",
      employeeId,
      clockType: type,
      time: formatBrusselsTime(at),
    });
    // The names are back in a moment: with the new status on them.
    void refreshWhenReachable(router);
    return true;
  }

  if (phase.kind === "done") {
    const tone = DONE_TONE[phase.clockType];
    return (
      <div
        role="status"
        className={cx(
          "flex min-h-dvh flex-col items-center justify-center gap-8 p-6 text-center",
          tone.block,
        )}
      >
        <span
          aria-hidden="true"
          className={cx(
            "flex size-32 items-center justify-center rounded-hero motion-safe:animate-pop-in",
            tone.check,
          )}
        >
          <Check className="size-16" strokeWidth={2.5} />
        </span>
        <p className="max-w-2xl text-large-title">
          {t(DONE_KEY[phase.clockType], {
            time: phase.time,
            name: firstName(phase.person.name),
          })}
        </p>
        {phase.forgotten ? (
          <p className="max-w-2xl text-title-3 font-normal">
            {t(
              phase.clockType === "clock_out"
                ? "kiosk.forgottenDone"
                : "kiosk.forgottenPauseDone",
            )}
          </p>
        ) : null}
        <div className="w-full max-w-sm">
          <Button
            variant={tone.button}
            size="lg"
            onClick={() => dispatch({ type: "back" })}
          >
            {t("kiosk.doneBack")}
          </Button>
        </div>
      </div>
    );
  }

  if (phase.kind === "action") {
    // The block takes the person's current status colour; the words say it too.
    const surface: ClockSurface =
      phase.state === "working"
        ? "forest"
        : phase.state === "on_break"
          ? "amber"
          : "light";
    const { day } = phase;
    const status = (
      <p className="text-title-2 font-normal">
        {phase.state === "working"
          ? t("kiosk.stateWorking")
          : phase.state === "on_break"
            ? t("kiosk.stateBreak")
            : t("kiosk.stateOff")}
        {day?.since != null && day.notice?.kind !== "forgotten"
          ? ` ${t("clock.heroSince", { time: formatBrusselsTime(new Date(day.since)) })}`
          : null}
      </p>
    );
    return (
      <div
        className={cx("grid min-h-dvh", day !== null && "lg:grid-cols-[1.12fr_1fr]")}
      >
        <div
          className={cx(
            "flex flex-col",
            surface === "forest"
              ? "on-forest bg-forest text-white"
              : surface === "amber"
                ? "bg-break text-break-ink"
                : "bg-paper text-ink",
          )}
        >
          <div
            className={cx(
              "mx-auto flex w-full flex-1 flex-col gap-8 p-6 md:p-10",
              day === null ? "max-w-lg justify-center text-center" : "justify-between",
            )}
          >
            <div className="flex flex-col gap-1">
              <h1 className="text-large-title break-words">
                {t("kiosk.actionTitle", { name: firstName(phase.person.name) })}
              </h1>
              {status}
            </div>
            {day === null ? null : day.notice?.kind === "forgotten" ? (
              <KioskNoticeCard notice={day.notice} onBreak={day.onBreak} />
            ) : day.workedMs > 0 ? (
              <BigFigure value={formatBarTime(day.workedMs)}>
                {t("kiosk.workedToday")}
              </BigFigure>
            ) : (
              // The time that "Start werk" will record.
              <BigFigure value={formatBrusselsTime(now)}>
                {formatBrusselsLongDay(now)}
              </BigFigure>
            )}
            <div className="flex flex-col gap-4">
              {phase.error ? (
                <Notice tone="error">{errorText(phase.error)}</Notice>
              ) : null}
              <ClockActions
                state={phase.state}
                surface={surface}
                row={day !== null}
                disabled={phase.busy}
                onStartWork={() => clock("clock_in")}
                onStopWork={() => clock("clock_out")}
                onStartBreak={() => clock("break_start")}
                onStopBreak={() => clock("break_end")}
              />
              <div className={cx(day !== null && "lg:hidden")}>
                <Button
                  variant={surface === "forest" ? "ghost-on-forest" : "secondary"}
                  size="md"
                  wide
                  onClick={() => dispatch({ type: "back" })}
                >
                  {t("kiosk.backToNames")}
                </Button>
              </div>
            </div>
          </div>
        </div>
        {day !== null ? (
          <div className="flex flex-col justify-between gap-6 bg-paper p-6 md:p-10">
            <KioskDayPanel day={day} />
            <div className="hidden lg:block">
              <Button
                variant="secondary"
                size="lg"
                onClick={() => dispatch({ type: "back" })}
              >
                {t("kiosk.backToNames")}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  // `hasPin` follows the roster, so a PIN set a moment ago opens the pad as
  // soon as the refresh below lands.
  let selected: KioskPerson | null = null;
  if (phase.kind === "pin") {
    const current = employees.find((employee) => employee.id === phase.person.id);
    selected =
      current === undefined
        ? phase.person
        : { ...phase.person, hasPin: current.hasPin };
  }

  function select(employee: KioskEmployee | null) {
    if (employee === null) {
      dispatch({ type: "back" });
      return;
    }
    // "No PIN yet" may be stale: ask the server again.
    if (employee.hasPin === false) void refreshWhenReachable(router);
    dispatch({
      type: "select",
      person: {
        id: employee.id,
        name: employee.name,
        hasPin: employee.hasPin !== false,
      },
    });
  }

  return (
    <KioskHome
      place={place}
      now={now}
      employees={employees}
      selected={selected}
      onSelect={select}
      onSubmitPin={submitPin}
      busy={phase.kind === "pin" && phase.busy}
      error={phase.kind === "pin" && phase.error ? errorText(phase.error) : null}
      notice={networkFailed || !online ? t("kiosk.offlineNotice") : null}
    />
  );
}
