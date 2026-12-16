"use client";

import { useId, type ReactNode } from "react";

import { t } from "@cloxa/i18n";

import { cx } from "./cx";
import { useModalDialog } from "./useModalDialog";

export interface ModalProps {
  open: boolean;
  /** Called once closed: Esc, a tap outside, the close button, or `open` turning false. */
  onClose: () => void;
  title: string;
  /** Plain-language consequences, right under the title. */
  description?: ReactNode;
  children: ReactNode;
  /** The close button's label ("Sluiten" by default, "Klaar" after a result). */
  closeLabel?: string;
}

/**
 * A centred modal card for a short, focused task: a PIN, a pairing code, an
 * offboarding decision. Anything with several fields or that belongs beside
 * a list is an `EditPanel`; a yes/no question is an `Alert`. A native modal
 * `<dialog>`: the page behind is inert, Esc closes it, focus returns to the
 * opener. Never `confirm()`.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  closeLabel,
}: ModalProps) {
  const { ref, requestClose } = useModalDialog(open, onClose);
  const titleId = useId();
  const descriptionId = useId();

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      // The dialog box is filled by its content, so only a backdrop tap targets it.
      onClick={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
      className={cx(
        "m-auto flex max-h-[85dvh] w-[min(34rem,calc(100%-2rem))] max-w-none flex-col rounded-alert border-0 bg-paper p-0 text-ink",
        "not-open:hidden data-closing:animate-fade-out open:motion-safe:animate-alert-in",
        "backdrop:bg-ink/50 open:backdrop:animate-fade-in data-closing:backdrop:animate-fade-out",
      )}
    >
      <div className="flex min-h-16 shrink-0 items-center justify-between gap-3 px-gutter pt-3 md:px-8 md:pt-4">
        <h2 id={titleId} className="min-w-0 text-title-3 break-words">
          {title}
        </h2>
        <button
          type="button"
          onClick={requestClose}
          className="focus-ring min-h-touch-target shrink-0 rounded-control border-[1.5px] border-line bg-card px-4 text-body font-bold text-ink pressable"
        >
          {closeLabel ?? t("common.close")}
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-contain px-gutter pt-2 pb-6 md:px-8 md:pb-8">
        {description ? (
          <div id={descriptionId} className="text-body text-ink-2">
            {description}
          </div>
        ) : null}
        {children}
      </div>
    </dialog>
  );
}
