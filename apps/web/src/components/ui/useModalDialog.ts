"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** A little more than the longest exit animation (120ms); a safety net if `animationend` never fires. */
const EXIT_FALLBACK_MS = 200;

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Drives a native modal `<dialog>` from an `open` prop, for `Modal`,
 * `EditPanel` and `Alert`:
 *
 * - `showModal()` makes the page behind inert, so focus stays inside.
 * - Closing (Esc, the backdrop, a button, or `open` turning false)
 *   first plays the exit animation (`data-closing`), then closes. The dialog
 *   is inert meanwhile, so a double click never presses a button twice.
 * - `shown` is the content to render: the caller's while open, and the last
 *   open content while it closes. A form that saved, or a request that was
 *   approved, therefore never leaves an empty panel behind for a moment.
 * - Focus goes back to whatever opened the dialog.
 * - `onClose` runs once the dialog has actually closed.
 */
export function useModalDialog<Content extends object>(
  open: boolean,
  onClose: () => void,
  content: Content,
) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const closing = useRef(false);
  const onCloseRef = useRef(onClose);
  // Remembered from the last open render (adjusted during render, no extra effect pass).
  const [last, setLast] = useState<Content | null>(null);
  if (open && (last === null || !sameContent(last, content))) setLast(content);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const requestClose = useCallback(() => {
    const dialog = ref.current;
    if (!dialog?.open || closing.current) return;
    if (prefersReducedMotion()) {
      dialog.close();
      return;
    }
    closing.current = true;
    dialog.dataset["closing"] = "";
    dialog.inert = true;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(fallback);
      dialog.removeEventListener("animationend", onEnd);
      dialog.close();
    };
    // The dialog's own exit animation, not the backdrop's (a pseudo-element).
    const onEnd = (event: AnimationEvent) => {
      if (event.target === dialog && event.pseudoElement === "") finish();
    };
    dialog.addEventListener("animationend", onEnd);
    const fallback = window.setTimeout(finish, EXIT_FALLBACK_MS);
  }, []);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      opener.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      closing.current = false;
      delete dialog.dataset["closing"];
      dialog.inert = false;
      dialog.showModal();
    } else if (!open && dialog.open) {
      requestClose();
    }
  }, [open, requestClose]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const onCancel = (event: Event) => {
      // Esc: animate out instead of vanishing.
      event.preventDefault();
      requestClose();
    };
    const onClosed = () => {
      closing.current = false;
      delete dialog.dataset["closing"];
      dialog.inert = false;
      setLast(null);
      opener.current?.focus({ preventScroll: true });
      opener.current = null;
      onCloseRef.current();
    };
    dialog.addEventListener("cancel", onCancel);
    dialog.addEventListener("close", onClosed);
    return () => {
      dialog.removeEventListener("cancel", onCancel);
      dialog.removeEventListener("close", onClosed);
    };
  }, [requestClose]);

  return { ref, requestClose, shown: open ? content : (last ?? content) };
}

/** Same values under the same names; React elements are compared by identity. */
function sameContent<Content extends object>(a: Content, b: Content): boolean {
  return (Object.keys(b) as (keyof Content)[]).every((key) =>
    Object.is(a[key], b[key]),
  );
}
