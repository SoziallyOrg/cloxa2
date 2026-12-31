"use client";

import { createContext, use, useCallback, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { t } from "@cloxa/i18n";

import type { ClockBarData } from "@/lib/clock/bar";
import { displayedState } from "@/lib/offline/queue";
import { useShellCopyFromBar } from "@/lib/offline/use-shell-copy";

import { Alert } from "../ui/Alert";
import { CRing } from "../ui/CRing";
import { cx } from "../ui/cx";
import { Notice } from "../ui/Notice";
import { clockBarModel } from "./clock-bar";
import { useClockRunner } from "./use-clock-runner";
import {
  ClockConfirmation,
  clockSuccess,
  type ClockSuccess,
} from "./ClockConfirmation";

/** The Klok screen has its own big clock: the bar stays away from it. */
const KLOK_PATH = "/app";

const ClockBarContext = createContext(false);

/**
 * Tells the frame whether a clock bar is (or may be) shown, so it can leave
 * room for it: `ClockBarSpacer` at the end of the page, and
 * `--clock-bar-space` for whatever else sticks to the bottom of the screen
 * (`above-tab-bar` in globals.css). Stable across navigation.
 */
export function ClockBarProvider({
  data,
  children,
}: {
  data: ClockBarData | null;
  children: ReactNode;
}) {
  const shown = usePathname() !== KLOK_PATH && data !== null;
  return (
    <ClockBarContext value={shown}>
      <div className="contents" {...(shown ? { "data-clock-bar-room": "" } : {})}>
        {children}
      </div>
    </ClockBarContext>
  );
}

/** Empty space the height of the bar, so nothing hides behind it. */
export function ClockBarSpacer({ placement }: { placement: "content" | "sidebar" }) {
  if (!use(ClockBarContext)) return null;
  return (
    <div
      aria-hidden="true"
      className={cx(
        placement === "content"
          ? "h-(--clock-bar-space) shrink-0"
          : "hidden h-34 shrink-0 tall-desktop:block",
      )}
    />
  );
}

/**
 * Shown in both areas whenever the person is clocked in and not on Klok, as
 * one row: above the tab bar on phones, along the bottom from 768px. On a
 * desktop window that is tall enough it sits in the sidebar, above the
 * account; in a low window it would cover the menu there, so it stays along
 * the bottom. One instance, positioned by CSS, so there is one offline queue
 * and one set of idempotency keys.
 */
export function ClockBar({ data }: { data: ClockBarData | null }) {
  const onClock = usePathname() === KLOK_PATH;
  useShellCopyFromBar(
    data === null ? "off" : JSON.stringify([data.state, data.since, data.siteId]),
    data,
    onClock,
  );
  // Here and not in the bar: after a stop the bar is gone before anyone could read it.
  const [recorded, setRecorded] = useState<ClockSuccess | null>(null);
  return (
    <>
      {data === null || onClock ? null : (
        <ClockBarRunner data={data} onRecorded={setRecorded} />
      )}
      {recorded ? (
        <ClockConfirmation success={recorded} onDone={() => setRecorded(null)} />
      ) : null}
    </>
  );
}

const ACTION = {
  break_start: "startBreak",
  break_end: "stopBreak",
  clock_out: "stopWork",
} as const;

function ClockBarRunner({
  data,
  onRecorded,
}: {
  data: ClockBarData;
  onRecorded: (success: ClockSuccess) => void;
}) {
  const { now, online, queue, error, setError, messages, setMessages, run } =
    useClockRunner({
      employeeId: data.employeeId,
      siteId: data.siteId,
      initialNow: data.now,
    });
  const [pending, setPending] = useState<"break" | "stop" | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);

  // A message or an unsent press makes the bar taller: the room follows it.
  const measure = useCallback((bar: HTMLElement) => {
    const room = bar.closest<HTMLElement>("[data-clock-bar-room]");
    if (!room) return;
    const observer = new ResizeObserver(() => {
      room.style.setProperty("--clock-bar-height", `${bar.offsetHeight}px`);
    });
    observer.observe(bar);
    return () => {
      observer.disconnect();
      room.style.removeProperty("--clock-bar-height");
    };
  }, []);

  const displayed = displayedState(
    { state: data.state, since: data.since },
    queue.pending,
  );
  const model = clockBarModel({
    state: displayed.state,
    since: displayed.since,
    // A refresh brings a newer server "now"; never show time before it.
    now: Math.max(now, data.now),
    todayShifts: data.openShifts,
    pending: queue.pending,
  });
  // With the bar gone the question is gone too: not again when it comes back.
  if (confirmStop && model === null) setConfirmStop(false);
  if (model === null) return null;

  const onBreak = model.kind === "on_break";
  const disabled = (!online && !queue.supported) || pending !== null;

  async function press(
    kind: "break" | "stop",
    type: "break_start" | "break_end" | "clock_out",
  ) {
    if (pending !== null) return;
    setPending(kind);
    const result = await run(type);
    setPending(null);
    if (result && result !== "cancelled")
      onRecorded(clockSuccess(ACTION[type], result));
  }

  return (
    <section
      ref={measure}
      aria-label={t("shell.clockBarLabel")}
      className={cx(
        "fixed z-40 flex flex-col gap-3 rounded-clock p-3 print:hidden",
        // Phone: above the tab bar. From 768px: along the bottom, beside the sidebar.
        "inset-x-3 bottom-[calc(var(--spacing-tab-bar)+env(safe-area-inset-bottom)+0.5rem)]",
        "md:right-3 md:bottom-3 md:left-[calc(var(--spacing-sidebar-icons)+0.75rem)]",
        "lg:right-auto lg:left-[calc(var(--spacing-sidebar)+0.75rem)] lg:w-104",
        // Desktop with enough height: in the sidebar, above the account entry.
        "tall-desktop:inset-x-auto tall-desktop:bottom-20 tall-desktop:left-4 tall-desktop:w-[calc(var(--spacing-sidebar)-2rem)]",
        onBreak ? "bg-break text-break-ink" : "on-forest bg-forest text-white",
      )}
    >
      <div className="flex items-center justify-between gap-3 tall-desktop:flex-col tall-desktop:items-stretch">
        <div className="flex min-w-0 items-center gap-3">
          <span className="hidden shrink-0 min-[390px]:block">
            <CRing
              progress={model.progress}
              size={46}
              tone={onBreak ? "on-amber" : "on-forest"}
              running={!onBreak}
            />
          </span>
          <div className="min-w-0">
            <p
              className={cx(
                "text-footnote font-semibold",
                onBreak ? "text-break-ink" : "text-on-forest-2",
              )}
            >
              {model.title}
            </p>
            <p className="text-title-2 tabular-nums">
              <span aria-hidden="true">{model.time}</span>
              <span className="sr-only">{model.spoken}</span>
            </p>
          </div>
        </div>
        {model.stopMissing ? (
          <Link
            href={KLOK_PATH}
            className={cx(
              BUTTON,
              "inline-flex shrink-0 items-center justify-center",
              onBreak ? "bg-forest text-white" : "bg-lime text-forest-deep",
            )}
          >
            {t("shell.clockBarFillIn")}
          </Link>
        ) : (
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              disabled={disabled}
              onClick={() => void press("break", onBreak ? "break_end" : "break_start")}
              className={cx(
                BUTTON,
                onBreak
                  ? "bg-forest text-white hover:bg-forest-deep"
                  : "bg-white/14 text-white hover:bg-white/20",
              )}
            >
              {model.secondaryLabel}
            </button>
            {/* On a break only "Verder werken" works (stopping is refused), as on Klok. */}
            {onBreak ? null : (
              <button
                type="button"
                disabled={disabled}
                onClick={() => setConfirmStop(true)}
                className={cx(BUTTON, "bg-lime text-forest-deep hover:bg-lime/90")}
              >
                {model.stopLabel}
              </button>
            )}
          </div>
        )}
      </div>
      {queue.pending.length > 0 ? (
        <p className="text-callout font-semibold">{t("shell.clockBarNotSent")}</p>
      ) : null}
      {messages.map((message, index) => (
        <Notice
          key={`${message.key}-${index}`}
          tone={message.tone}
          autoFocus={false}
          onDismiss={() =>
            setMessages((current) => current.filter((_, i) => i !== index))
          }
        >
          {t(message.key, message.values)}
        </Notice>
      ))}
      {error ? (
        <p role="alert" className="text-callout font-semibold">
          {error}{" "}
          <button
            type="button"
            onClick={() => setError(null)}
            className="focus-ring min-h-touch-target rounded-control px-3 underline"
          >
            {t("common.close")}
          </button>
        </p>
      ) : null}
      <Alert
        open={confirmStop}
        onClose={() => setConfirmStop(false)}
        title={t("shell.clockBarStopTitle")}
        message={t("shell.clockBarStopMessage")}
        confirmLabel={t("shell.clockBarStopConfirm")}
        // Reset here, not only in onClose: the bar can go away before the
        // dialog has closed, and it would open again by itself.
        onConfirm={() => {
          setConfirmStop(false);
          void press("stop", "clock_out");
        }}
      />
    </section>
  );
}

const BUTTON =
  "pressable-large focus-ring min-h-touch-target flex-1 rounded-control px-3 text-subhead font-bold whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-60 sm:px-4 sm:text-callout tall-desktop:px-2.5";
