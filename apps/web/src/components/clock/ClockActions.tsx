"use client";

import { useEffect, useId, useState } from "react";
import { Check } from "lucide-react";

import { formatBrusselsTime, t } from "@cloxa/i18n";
import type { ShiftState } from "@cloxa/domain";

import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { cx } from "../ui/cx";
import { error as errorHaptic, tap } from "../ui/haptics";

export type ActionKind = "startWork" | "stopWork" | "startBreak" | "stopBreak";

const SUCCESS_KEY: Record<
  ActionKind,
  "startedAt" | "stoppedAt" | "breakStartedAt" | "breakStoppedAt"
> = {
  startWork: "startedAt",
  stopWork: "stoppedAt",
  startBreak: "breakStartedAt",
  stopBreak: "breakStoppedAt",
};

/**
 * The confirmation is a full colour block, like the status itself: forest when
 * working, amber on pause, grey when done. The words always say it too.
 */
const SUCCESS_BLOCK: Record<ActionKind, { block: string; check: string }> = {
  startWork: {
    block: "on-forest bg-forest text-white",
    check: "bg-lime text-forest-deep",
  },
  stopBreak: {
    block: "on-forest bg-forest text-white",
    check: "bg-lime text-forest-deep",
  },
  startBreak: { block: "bg-break text-break-ink", check: "bg-forest text-white" },
  stopWork: { block: "bg-idle text-ink", check: "bg-forest text-white" },
};

const SUCCESS_DISPLAY_MS = 4000;
/** Long enough for the fade out. */
const SUCCESS_EXIT_MS = 150;

/** Success with the time the server recorded (what the confirmation shows). */
export interface RecordedClock {
  readonly recordedAt: string;
}

/** `true` on success; a `RecordedClock` on success with the server's time; `"queued"` when kept on the device to send later (offline);
 * `false` leaves the button idle without celebrating (the caller is expected to
 * show its own error); `"cancelled"` when the person backed out of a question
 * (nothing happened, so no error either). */
export type ClockActionResult = boolean | "queued" | "cancelled" | RecordedClock;
export type ClockActionCallback = () => ClockActionResult | Promise<ClockActionResult>;

/** The colour of the block the buttons sit on: it decides which variants read well. */
export type ClockSurface = "light" | "forest" | "amber";

/** One place to start work from ("Op de werkplek", "Thuis"), asked before anything is pending. */
export interface StartChoice {
  key: string;
  label: string;
  onSelect: ClockActionCallback;
  /** The usual answer: the filled button. The order never changes. */
  preferred?: boolean;
}

export interface ClockActionsProps {
  state: ShiftState;
  /** `forest` (Klok working, kiosk): lime main action, glass secondary. `amber` (on pause) and `light`: forest main action. */
  surface?: ClockSurface;
  onStartWork: ClockActionCallback;
  /**
   * Telework: instead of one "Start werk", the question "Waar werk je
   * vandaag?" with one big button per answer. The person answers first;
   * the busy state only starts after that.
   */
  startChoices?: readonly StartChoice[];
  startQuestion?: string;
  onStopWork: ClockActionCallback;
  onStartBreak: ClockActionCallback;
  onStopBreak: ClockActionCallback;
  /** The two buttons beside each other instead of under each other (a tablet on its side). */
  row?: boolean;
  /** Disables every button, e.g. while offline. */
  disabled?: boolean;
  /** "Stop werk" first asks "Stop je werk?" (the employee app; the kiosk does not). */
  confirmStop?: boolean;
  /**
   * Renders the success confirmation immediately, as if `action` had just
   * completed at `time`. For the design preview only — real usage always
   * reaches success through a click.
   */
  previewSuccess?: { action: ActionKind; time: string };
}

interface Success {
  action: ActionKind;
  time: string;
  queued?: boolean;
  /** Fading out; gone right after. */
  leaving?: boolean;
}

function leave(success: Success | null): Success | null {
  return success && !success.leaving ? { ...success, leaving: true } : success;
}

/**
 * The clock action(s) for the current state (the primary action plus
 * Pauze), and the full-screen confirmation after a press: a big check, the
 * time, a short vibration. It goes by itself after a few seconds, or at once on
 * a tap or Esc. Callbacks only — no data
 * fetching, so this stays reusable across the employee app and the kiosk.
 */
export function ClockActions({
  state,
  surface = "light",
  onStartWork,
  startChoices,
  startQuestion,
  onStopWork,
  onStartBreak,
  onStopBreak,
  row = false,
  disabled = false,
  confirmStop = false,
  previewSuccess,
}: ClockActionsProps) {
  // Asked before any press is pending, so the Stop button stays enabled and
  // focus returns to it when the dialog is cancelled.
  const [asking, setAsking] = useState(false);
  const mainVariant = surface === "forest" ? "action" : "primary";
  const sideVariant = surface === "forest" ? "ghost-on-forest" : "secondary";
  const [pending, setPending] = useState<ActionKind | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const questionId = useId();
  const [success, setSuccess] = useState<Success | null>(previewSuccess ?? null);
  // The question belongs to a running shift: when that ends elsewhere (a
  // refresh), it must not come back by itself with the next one.
  if (asking && state !== "working") setAsking(false);

  useEffect(() => {
    if (success === null || previewSuccess) return;

    if (success.leaving) {
      const timer = window.setTimeout(() => setSuccess(null), SUCCESS_EXIT_MS);
      return () => window.clearTimeout(timer);
    }
    const timer = window.setTimeout(() => setSuccess(leave), SUCCESS_DISPLAY_MS);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSuccess(leave);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [success, previewSuccess]);

  async function run(action: ActionKind, callback: ClockActionCallback) {
    // One press at a time: every button waits until this one has settled.
    if (pending !== null) return;
    setPending(action);
    const result = await callback();
    setPending(null);
    if (result === "cancelled") return;
    if (!result) {
      errorHaptic();
      return;
    }

    // The recorded fact, not this device's clock: a slow answer or a wrong
    // device clock must not change the time the person is shown. Queued presses
    // have no server time yet, so they show the press time with the offline note.
    const recorded =
      typeof result === "object" ? new Date(result.recordedAt) : new Date();
    setSuccess({
      action,
      time: formatBrusselsTime(
        Number.isNaN(recorded.getTime()) ? new Date() : recorded,
      ),
      queued: result === "queued",
    });
    tap();
  }

  function buttons() {
    const busy = disabled || pending !== null;

    if (state === "off" && startChoices && startChoices.length > 0) {
      return (
        <div role="group" aria-labelledby={questionId} className="flex flex-col gap-3">
          <p id={questionId} className="text-center text-headline">
            {startQuestion}
          </p>
          {startChoices.map((choice) => (
            <Button
              key={choice.key}
              size="xl"
              variant={choice.preferred ? mainVariant : sideVariant}
              loading={pending === "startWork" && chosen === choice.key}
              disabled={busy}
              onClick={() => {
                setChosen(choice.key);
                void run("startWork", choice.onSelect);
              }}
            >
              {choice.label}
            </Button>
          ))}
        </div>
      );
    }

    if (state === "off") {
      return (
        <Button
          size="xl"
          variant={mainVariant}
          loading={pending === "startWork"}
          disabled={busy}
          onClick={() => void run("startWork", onStartWork)}
        >
          {t("actions.startWork")}
        </Button>
      );
    }

    if (state === "working") {
      return (
        <div className={cx("flex flex-col gap-3", row && "md:flex-row-reverse")}>
          <Button
            size="xl"
            variant={mainVariant}
            loading={pending === "stopWork"}
            disabled={busy}
            onClick={() =>
              confirmStop ? setAsking(true) : void run("stopWork", onStopWork)
            }
          >
            {t("actions.stopWork")}
          </Button>
          <Alert
            open={asking}
            onClose={() => setAsking(false)}
            title={t("shell.clockBarStopTitle")}
            message={t("shell.clockBarStopMessage")}
            confirmLabel={t("shell.clockBarStopConfirm")}
            // Reset here, not only in onClose: the confirmation can unmount the
            // dialog before it has closed, and it would open again by itself.
            onConfirm={() => {
              setAsking(false);
              void run("stopWork", onStopWork);
            }}
          />
          <Button
            variant={sideVariant}
            {...(row ? { size: "xl" } : { wide: true })}
            loading={pending === "startBreak"}
            disabled={busy}
            onClick={() => void run("startBreak", onStartBreak)}
          >
            {t("actions.takeBreak")}
          </Button>
        </div>
      );
    }

    return (
      <Button
        size="xl"
        variant={mainVariant}
        loading={pending === "stopBreak"}
        disabled={busy}
        onClick={() => void run("stopBreak", onStopBreak)}
      >
        {t("actions.resumeWork")}
      </Button>
    );
  }

  // The buttons are back under the confirmation while it fades, so nothing
  // jumps in afterwards. Until then it stands alone.
  return (
    <>
      {success === null || success.leaving ? buttons() : null}
      {success ? (
        // It keeps covering the page until it is gone, so the tap that closes
        // it never reaches what is underneath.
        <div
          role="status"
          data-closing={success.leaving ? "" : undefined}
          onClick={(event) => {
            // The second click of a double press on the clock button must not
            // wave it away unread.
            if (previewSuccess || event.detail > 1) return;
            setSuccess(leave);
          }}
          className={cx(
            "inset-0 z-50 flex flex-col items-center justify-center gap-6 px-gutter text-center motion-safe:animate-fade-in motion-safe:data-closing:animate-fade-out",
            SUCCESS_BLOCK[success.action].block,
            previewSuccess ? "relative min-h-96 rounded-hero" : "fixed cursor-pointer",
          )}
        >
          <span
            aria-hidden="true"
            className={cx(
              "flex size-32 items-center justify-center rounded-full motion-safe:animate-pop-in",
              SUCCESS_BLOCK[success.action].check,
            )}
          >
            <Check aria-hidden="true" className="size-16" strokeWidth={2.25} />
          </span>
          <p className="text-title-1">
            {t(`actions.${SUCCESS_KEY[success.action]}`, { time: success.time })}
          </p>
          {success.queued ? (
            <p className="max-w-xs text-body">{t("offline.savedOnDevice")}</p>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
