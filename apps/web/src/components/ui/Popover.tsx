"use client";

import {
  createContext,
  use,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  type ComponentProps,
  type ReactNode,
} from "react";
import type { Route } from "next";
import Link from "next/link";

import { cx } from "./cx";
import { tap } from "./haptics";
import { placePopover } from "./popover-position";

interface PopoverContextValue {
  close: () => void;
}

const PopoverContext = createContext<PopoverContextValue | null>(null);

/** Closes the surrounding popover; focus goes back to its trigger. */
export function usePopoverClose(): () => void {
  const context = use(PopoverContext);
  if (!context) throw new Error("usePopoverClose needs a Popover");
  return context.close;
}

export interface PopoverProps {
  /** What the trigger button shows. */
  trigger: ReactNode;
  triggerClassName: string;
  /** Names the trigger when its content is not a plain label (an avatar). */
  triggerLabel?: string;
  /**
   * The trigger does nothing (e.g. while a choice made here is still being saved). It
   * keeps the focus it got back when the panel closed.
   */
  disabled?: boolean;
  /** What the panel is, for assistive technology ("Account"). */
  label: string;
  /** `start`: the panel's left edge meets the trigger's; `end`: the right edges meet. */
  align?: "start" | "end";
  /** At least as wide as the trigger, so it reads as one piece with it (the sidebar account button). */
  matchTriggerWidth?: boolean;
  /** Extra classes on the panel (width). */
  className?: string;
  children: ReactNode;
}

const PANEL =
  "popover-panel flex min-w-56 max-w-[min(22rem,calc(100vw-1rem))] flex-col gap-0.5 rounded-card border border-line bg-card p-1.5 text-left text-ink shadow-popover motion-safe:open:animate-popover-in";

const supportsAnchors = () =>
  typeof CSS !== "undefined" && CSS.supports("position-area", "block-end");

/**
 * A small anchored panel under its trigger: choices, an account menu, row
 * actions. A native `popover="auto"` opened by its trigger (`popoverTargetElement`): Esc and a
 * tap outside close it, focus returns to the trigger, it sits in the top
 * layer (never clipped). Positioned with CSS anchor positioning (it flips
 * above near the bottom edge); browsers without it get the same placement
 * from the trigger's rectangle (`placePopover`), repeated on scroll and resize.
 *
 * The content keeps its native semantics: links and buttons, no `role="menu"`
 * (that would promise arrow-key navigation). Use `PopoverLink` and
 * `PopoverButton`; a confirmation that follows an item closes the popover
 * first (`usePopoverClose`) and opens after, never on top of it.
 */
export function Popover({
  trigger,
  triggerClassName,
  triggerLabel,
  disabled = false,
  label,
  align = "start",
  matchTriggerWidth = false,
  className,
  children,
}: PopoverProps) {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => panelRef.current?.hidePopover(), []);
  const value = useMemo(() => ({ close }), [close]);

  useEffect(() => {
    const button = triggerRef.current;
    const panel = panelRef.current;
    if (!button || !panel) return;

    // The trigger is wired here, not in the markup: a tap before hydration
    // would open the panel natively, unplaced, and it would jump once the
    // page went live. Until then the tap does nothing.
    button.popoverTargetElement = panel;

    if (supportsAnchors()) {
      const name = `--pop-${id.replace(/[^a-zA-Z0-9]/g, "")}`;
      button.style.setProperty("anchor-name", name);
      panel.style.setProperty("position-anchor", name);
      panel.setAttribute("data-anchored", "");
      return () => {
        button.popoverTargetElement = null;
        button.style.removeProperty("anchor-name");
        panel.style.removeProperty("position-anchor");
        panel.removeAttribute("data-anchored");
      };
    }

    const place = () => {
      if (matchTriggerWidth) {
        panel.style.setProperty("min-width", `${button.offsetWidth}px`);
      }
      const result = placePopover({
        trigger: button.getBoundingClientRect(),
        // The natural height: a previous max-height must not shrink the measure.
        panel: { width: panel.offsetWidth, height: panel.scrollHeight },
        viewport: { width: window.innerWidth, height: window.innerHeight },
        align,
      });
      panel.style.setProperty("top", `${result.top}px`);
      panel.style.setProperty("left", `${result.left}px`);
      panel.style.setProperty("max-height", `${result.maxHeight}px`);
    };
    const onBeforeToggle = (event: Event) => {
      if ((event as ToggleEvent).newState === "open") {
        panel.setAttribute("data-placing", "");
      }
    };
    const onToggle = (event: Event) => {
      if ((event as ToggleEvent).newState !== "open") {
        window.removeEventListener("resize", place);
        window.removeEventListener("scroll", place, true);
        return;
      }
      place();
      panel.removeAttribute("data-placing");
      window.addEventListener("resize", place);
      window.addEventListener("scroll", place, true);
    };
    panel.addEventListener("beforetoggle", onBeforeToggle);
    panel.addEventListener("toggle", onToggle);
    return () => {
      button.popoverTargetElement = null;
      panel.removeEventListener("beforetoggle", onBeforeToggle);
      panel.removeEventListener("toggle", onToggle);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [id, align, matchTriggerWidth]);

  return (
    <PopoverContext value={value}>
      <button
        ref={triggerRef}
        type="button"
        aria-controls={id}
        aria-disabled={disabled || undefined}
        onClick={disabled ? (event) => event.preventDefault() : undefined}
        {...(triggerLabel ? { "aria-label": triggerLabel } : {})}
        className={triggerClassName}
      >
        {trigger}
      </button>
      <div
        ref={panelRef}
        id={id}
        popover="auto"
        aria-label={label}
        data-align={align}
        {...(matchTriggerWidth ? { "data-match-width": "" } : {})}
        className={cx(PANEL, className)}
      >
        {children}
      </div>
    </PopoverContext>
  );
}

const ITEM =
  "pressable focus-ring flex min-h-touch-target w-full items-center gap-3 rounded-control px-3 py-2 text-left text-body font-semibold";

function itemClass(destructive: boolean, extra?: string) {
  return cx(
    ITEM,
    destructive
      ? "text-danger not-disabled:hover:bg-danger-tint"
      : "text-ink not-disabled:hover:bg-fill",
    extra,
  );
}

/** A link in a popover: closes it, then navigates. */
export function PopoverLink({
  href,
  onClick,
  className,
  ...props
}: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  const close = usePopoverClose();
  return (
    <Link
      {...props}
      href={href as Route}
      className={itemClass(false, className)}
      onClick={(event) => {
        close();
        onClick?.(event);
      }}
    />
  );
}

/**
 * A button in a popover. The popover closes first, then `onClick` runs, so a
 * confirmation it opens never stacks on the popover and focus returns to the
 * trigger before the next surface opens.
 */
export function PopoverButton({
  onClick,
  destructive = false,
  className,
  ...props
}: Omit<ComponentProps<"button">, "type"> & { destructive?: boolean }) {
  const close = usePopoverClose();
  return (
    <button
      {...props}
      type="button"
      className={itemClass(destructive, className)}
      onClick={(event) => {
        tap();
        close();
        onClick?.(event);
      }}
    />
  );
}

/** A quiet heading line inside a popover (what the choice is about). */
export function PopoverHeading({ children }: { children: ReactNode }) {
  return (
    <p className="px-3 pt-2 pb-1 text-subhead break-words text-ink-2">{children}</p>
  );
}
