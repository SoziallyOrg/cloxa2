"use client";

import { useId, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";

import { t } from "@cloxa/i18n";

import { cx } from "./cx";
import { useModalDialog } from "./useModalDialog";

export interface EditPanelProps {
  open: boolean;
  /** Called once closed: Esc, the close or back button, or `open` turning false. */
  onClose: () => void;
  title: string;
  /** Plain-language context under the title (a name, the consequence). */
  description?: ReactNode;
  children: ReactNode;
  /** The close button's label ("Sluiten" by default, "Annuleer" for a form). */
  closeLabel?: string;
}

/**
 * The surface for editing and for contextual detail, so the list stays where
 * it is (docs/design.md, Motion and navigation):
 *
 * - 1280px and wider: 440px over the right edge, where the detail column is.
 *   The list beside it stays readable under a light shade: the page behind a
 *   modal does not react, so it must not look as if it does.
 * - 768 to 1279px: a drawer from the right edge, 400px, the list still visible.
 * - Phones: a full screen that looks like a page, with "Terug" and the title.
 *
 * A native modal `<dialog>` (`useModalDialog`): focus stays inside, Esc closes,
 * focus returns to the trigger. A tap outside never closes it: a form may hold
 * typed text. Opened from within another panel it covers it, and its "Terug"
 * returns to that panel.
 */
export function EditPanel({
  open,
  onClose,
  title,
  description,
  children,
  closeLabel,
}: EditPanelProps) {
  const { ref, requestClose, shown } = useModalDialog(open, onClose, {
    title,
    description,
    children,
  });
  const titleId = useId();
  const descriptionId = useId();

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={shown.description ? descriptionId : undefined}
      className={cx(
        // Phone: a page. Fade only; pages never slide.
        "fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none flex-col overflow-hidden rounded-none border-0 bg-paper p-0 text-left text-ink open:flex",
        // Tablet: the drawer.
        "md:inset-y-0 md:right-0 md:left-auto md:w-edit-panel md:border-l md:border-line",
        "xl:w-edit-panel-wide",
        // The exit variants carry `motion-safe` too: that sorts them after the
        // entry variants, which would otherwise win while the dialog is still open.
        "motion-safe:open:animate-fade-in motion-safe:data-closing:animate-fade-out",
        "md:motion-safe:open:animate-panel-in md:motion-safe:data-closing:animate-panel-out",
        "backdrop:bg-ink/40 xl:backdrop:bg-ink/20",
        "motion-safe:open:backdrop:animate-fade-in motion-safe:data-closing:backdrop:animate-fade-out",
      )}
    >
      <div className="flex shrink-0 flex-col gap-1 border-b border-line bg-card px-gutter pt-2 pb-3 md:px-6 md:pt-4">
        <button
          type="button"
          onClick={requestClose}
          className="focus-ring -ml-3 inline-flex min-h-bar-button items-center gap-2 self-start rounded-control px-3 text-body font-semibold text-forest md:hidden"
        >
          <ArrowLeft
            aria-hidden="true"
            className="size-5 shrink-0"
            strokeWidth={2.25}
          />
          {t("ui.back")}
        </button>
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} className="min-w-0 py-2 text-title-3 break-words">
            {shown.title}
          </h2>
          <button
            type="button"
            onClick={requestClose}
            className="focus-ring hidden min-h-touch-target shrink-0 rounded-control border-[1.5px] border-line bg-card px-4 text-body font-bold text-ink pressable md:block"
          >
            {closeLabel ?? t("common.close")}
          </button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-contain px-gutter py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] md:px-6">
        {shown.description ? (
          <div id={descriptionId} className="text-body text-ink-2">
            {shown.description}
          </div>
        ) : null}
        {shown.children}
      </div>
    </dialog>
  );
}
