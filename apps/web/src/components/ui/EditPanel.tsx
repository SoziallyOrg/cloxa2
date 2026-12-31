"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";

import { t } from "@cloxa/i18n";

import { Button } from "./Button";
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
  /** Room for an example beside the form (what a kiosk shows), from 1280px. */
  wide?: boolean;
  /**
   * Whether something would be lost by closing. A form with choices that are no typing
   * (a switch, a time from the list) says so itself; without it, typing counts.
   */
  dirty?: boolean | undefined;
  /** False while it shows something that cannot be shown again (a pairing code). */
  closeOutside?: boolean;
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
 * A native modal `<dialog>` (`useModalDialog`): focus stays inside, Esc and a tap
 * outside close it, focus returns to the trigger. With something filled in that is
 * not saved yet, a tap outside asks first. Opened from within another panel it covers
 * it, and its "Terug" returns to that panel.
 */
export function EditPanel({
  open,
  onClose,
  title,
  description,
  children,
  closeLabel,
  wide = false,
  dirty,
  closeOutside = true,
}: EditPanelProps) {
  const { ref, requestClose, shown } = useModalDialog(open, onClose, {
    title,
    description,
    children,
  });
  const titleId = useId();
  const descriptionId = useId();
  // Something was filled in since the panel opened (or since the last saved step).
  const [typed, setTyped] = useState(false);
  const changed = dirty ?? typed;
  const [asking, setAsking] = useState(false);
  // A press that starts inside (selecting text) and ends outside is no tap outside.
  const pressedOutside = useRef(false);
  // Another title is another step (the PIN after the person was added): saved so far.
  const [seen, setSeen] = useState({ open, title });
  if (open !== seen.open || (open && title !== seen.title)) {
    setSeen({ open, title });
    setTyped(false);
    setAsking(false);
  }

  // The dialog itself is only hit on its backdrop: its content fills it completely.
  const outside = (event: { target: EventTarget; currentTarget: EventTarget }) =>
    event.target === event.currentTarget;

  return (
    <dialog
      ref={ref}
      onInput={() => setTyped(true)}
      onPointerDown={(event) => {
        // With a small panel open (the list of a time) this press only closes that one.
        pressedOutside.current =
          closeOutside &&
          outside(event) &&
          document.querySelector("[popover]:popover-open") === null;
      }}
      onClick={(event) => {
        if (!outside(event) || !pressedOutside.current) return;
        if (changed) setAsking(true);
        else requestClose();
      }}
      aria-labelledby={titleId}
      aria-describedby={shown.description ? descriptionId : undefined}
      className={cx(
        // Phone: a page. Fade only; pages never slide.
        "fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none flex-col overflow-hidden rounded-none border-0 bg-paper p-0 text-left text-ink open:flex",
        // Tablet: the drawer.
        "md:inset-y-0 md:right-0 md:left-auto md:w-edit-panel md:border-l md:border-line",
        wide ? "xl:w-[68rem]" : "xl:w-edit-panel-wide",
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
      {asking ? (
        <div
          role="alert"
          className="flex shrink-0 flex-col gap-3 border-b border-line bg-fill px-gutter py-4 md:px-6"
        >
          <p className="text-body font-semibold">{t("ui.unsavedQuestion")}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setAsking(false)}
            >
              {t("ui.unsavedStay")}
            </Button>
            <Button type="button" variant="plain" size="sm" onClick={requestClose}>
              {t("ui.unsavedLeave")}
            </Button>
          </div>
        </div>
      ) : null}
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
