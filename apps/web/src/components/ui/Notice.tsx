"use client";

import { useEffect, useRef, type ReactNode } from "react";

import { t } from "@cloxa/i18n";

import { cx } from "./cx";

export type NoticeTone = "info" | "success" | "error";

export interface NoticeProps {
  tone: NoticeTone;
  children: ReactNode;
  onDismiss?: () => void;
  /** Takes focus when it appears (default), so it is not missed on a long page. */
  autoFocus?: boolean;
  /** One follow-up control under the text (e.g. "Herlaad"). */
  action?: ReactNode;
}

const TONE_CLASSES: Record<NoticeTone, string> = {
  info: "bg-fill text-ink",
  success: "bg-working-tint font-medium text-forest",
  error: "bg-danger-tint font-medium text-danger-tint-ink",
};

/**
 * An inline note, placed next to what caused it. Announces itself
 * (`role="status"` for info and success, `role="alert"` for errors) and
 * takes focus so it isn't missed on a long page.
 */
export function Notice({
  tone,
  children,
  onDismiss,
  autoFocus = true,
  action,
}: NoticeProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  return (
    <div
      ref={ref}
      tabIndex={-1}
      role={tone === "error" ? "alert" : "status"}
      className={cx(
        "focus-ring flex items-start justify-between gap-4 rounded-control py-3 pr-2 pl-4 text-body",
        TONE_CLASSES[tone],
      )}
    >
      {action ? (
        <div className="flex flex-col items-start gap-3 py-1">
          <p>{children}</p>
          {action}
        </div>
      ) : (
        <p className="py-1">{children}</p>
      )}
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={t("ui.dismiss")}
          className="focus-ring min-h-touch-target shrink-0 pressable rounded-control px-3 text-subhead font-normal text-ink-2"
        >
          {t("common.close")}
        </button>
      ) : null}
    </div>
  );
}
