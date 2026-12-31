"use client";

import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";

import { formatBrusselsTime, t } from "@cloxa/i18n";

import { cx } from "../ui/cx";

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

export interface ClockSuccess {
  readonly action: ActionKind;
  /** Brussels wall time. */
  readonly time: string;
  readonly queued?: boolean;
}

/**
 * What a press recorded. The recorded fact, not this device's clock: a slow answer or a
 * wrong device clock must not change the time the person is shown. Queued presses have no
 * server time yet, so they show the press time with the offline note.
 */
export function clockSuccess(
  action: ActionKind,
  result: true | "queued" | { readonly recordedAt: string },
): ClockSuccess {
  const recorded =
    typeof result === "object" ? new Date(result.recordedAt) : new Date();
  return {
    action,
    time: formatBrusselsTime(Number.isNaN(recorded.getTime()) ? new Date() : recorded),
    queued: result === "queued",
  };
}

/**
 * The full-screen confirmation after a press: a big check and the time. It goes by itself
 * after a few seconds, or at once on a tap or Esc. It keeps covering the page until it is
 * gone, so the tap that closes it never reaches what is underneath.
 */
export function ClockConfirmation({
  success,
  onLeaving,
  onDone,
  preview = false,
}: {
  success: ClockSuccess;
  /** It starts to fade: what is underneath can come back. */
  onLeaving?: () => void;
  onDone: () => void;
  /** For the design preview: stays, and in the page instead of over it. */
  preview?: boolean;
}) {
  const [leaving, setLeaving] = useState(false);
  const callbacks = useRef({ onLeaving, onDone });
  useEffect(() => {
    callbacks.current = { onLeaving, onDone };
  });

  useEffect(() => {
    if (preview) return;
    if (leaving) {
      callbacks.current.onLeaving?.();
      const timer = window.setTimeout(
        () => callbacks.current.onDone(),
        SUCCESS_EXIT_MS,
      );
      return () => window.clearTimeout(timer);
    }
    const timer = window.setTimeout(() => setLeaving(true), SUCCESS_DISPLAY_MS);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setLeaving(true);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [leaving, preview]);

  const tone = SUCCESS_BLOCK[success.action];
  return (
    <div
      role="status"
      data-closing={leaving ? "" : undefined}
      onClick={(event) => {
        // The second click of a double press on the clock button must not wave it
        // away unread.
        if (preview || event.detail > 1) return;
        setLeaving(true);
      }}
      className={cx(
        "inset-0 z-50 flex flex-col items-center justify-center gap-6 px-gutter text-center motion-safe:animate-fade-in motion-safe:data-closing:animate-fade-out",
        tone.block,
        preview ? "relative min-h-96 rounded-hero" : "fixed cursor-pointer",
      )}
    >
      <span
        aria-hidden="true"
        className={cx(
          "flex size-32 items-center justify-center rounded-full motion-safe:animate-pop-in",
          tone.check,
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
  );
}
