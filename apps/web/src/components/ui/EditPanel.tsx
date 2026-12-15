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
 * - 1280px and wider: fills the docked side-panel column (and may be wider
 *   while editing, 440px). The list stays visible beside it.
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
  const { ref, requestClose } = useModalDialog(open, onClose);
  const titleId = useId();
  const descriptionId = useId();

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      className={cx(
        // Phone: a page. Fade only; pages never slide.
        "fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none flex-col overflow-hidden rounded-none border-0 bg-paper p-0 text-ink open:flex",
        // Tablet: the drawer.
        "md:inset-y-0 md:right-0 md:left-auto md:w-edit-panel md:border-l md:border-line",
        // Wide desktop: over the side-panel column; the list beside it stays unshaded.
        "xl:w-edit-panel-wide",
        "data-closing:animate-fade-out open:motion-safe:animate-fade-in",
        "md:data-closing:animate-panel-out md:open:motion-safe:animate-panel-in",
        "backdrop:bg-ink/40 open:backdrop:animate-fade-in data-closing:backdrop:animate-fade-out",
        "xl:backdrop:bg-transparent",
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
            {title}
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
