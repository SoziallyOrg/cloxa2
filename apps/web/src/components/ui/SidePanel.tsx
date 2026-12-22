"use client";

import {
  createContext,
  use,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import { t } from "@cloxa/i18n";

import { cx } from "./cx";
import { EditPanel } from "./EditPanel";

interface SidePanelContextValue {
  target: HTMLElement | null;
  /** A page that fills the panel registers while it is mounted. */
  register: () => () => void;
}

const SidePanelContext = createContext<SidePanelContextValue | null>(null);

// 1280px: below that the main column needs the full width (docs/design.md → Layout).
const DESKTOP_QUERY = "(min-width: 80rem)";

function subscribeDesktop(onChange: () => void): () => void {
  const query = window.matchMedia(DESKTOP_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
const isDesktop = () => window.matchMedia(DESKTOP_QUERY).matches;
const noDesktopOnServer = () => false;

/** Whether the side panel column exists (>= 1280px); false while server-rendering. */
export function useIsDesktop(): boolean {
  return useSyncExternalStore(subscribeDesktop, isDesktop, noDesktopOnServer);
}

/**
 * Main column plus the optional 330px side panel, docked from 1280px
 * (docs/design.md). On routes that use it (`reserved`, a layout decision made
 * from the pathname, see `usesSidePanel`) the column exists from the first
 * render with an empty hint, so the page never changes width after
 * hydration. Elsewhere it takes no space until a page fills it with `SidePanel`.
 */
export function SidePanelHost({
  children,
  reserved = false,
}: {
  children: ReactNode;
  reserved?: boolean;
}) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [filled, setFilled] = useState(0);

  const register = useCallback(() => {
    setFilled((count) => count + 1);
    return () => setFilled((count) => count - 1);
  }, []);

  return (
    <SidePanelContext value={{ target, register }}>
      <div className="flex min-w-0 flex-1">
        {children}
        <aside
          aria-label={t("shell.sidePanelLabel")}
          className={cx(
            "sticky top-0 h-dvh w-side-panel shrink-0 overflow-y-auto border-l border-line bg-card p-5",
            reserved
              ? "hidden xl:block"
              : filled > 0
                ? "hidden motion-safe:animate-panel-in xl:block"
                : "hidden",
          )}
        >
          <div ref={setTarget} className="peer" />
          <p className="text-body text-ink-2 peer-not-empty:hidden">
            {t("ui.sidePanelEmpty")}
          </p>
        </aside>
      </div>
    </SidePanelContext>
  );
}

export interface SidePanelProps {
  /** The panel's heading ("Jan Janssens"); `pinned` content on desktop brings its own. */
  title: string;
  /** Whether something is chosen. Without a choice there is no column and no drawer. */
  open?: boolean;
  onClose?: () => void;
  /**
   * Wide desktop: the column always has content (Vandaag), so it stays without
   * a choice and has no close button. Below that, `open` decides as usual.
   */
  pinned?: boolean;
  children: ReactNode;
}

/**
 * Context for the current choice. Wide desktop (>= 1280px): in the side column,
 * which takes no space until something is chosen, so the list has the full
 * width. Below that: the same content in an `EditPanel` (a drawer, or a full
 * screen on phones). Both have the title and "Sluiten".
 * Rendered in one place only, so ids and form fields never double up.
 */
export function SidePanel({
  title,
  open = false,
  onClose = noop,
  pinned = false,
  children,
}: SidePanelProps) {
  const context = use(SidePanelContext);
  if (!context) throw new Error("SidePanel needs a SidePanelHost (the app frame)");
  const { target, register } = context;
  const desktop = useSyncExternalStore(subscribeDesktop, isDesktop, noDesktopOnServer);

  const docked = desktop && (pinned || open);
  useEffect(() => (docked ? register() : undefined), [register, docked]);

  if (!desktop) {
    return (
      <EditPanel open={open} onClose={onClose} title={title}>
        {children}
      </EditPanel>
    );
  }
  if (!docked || !target) return null;
  return createPortal(
    pinned ? (
      children
    ) : (
      <DockedPanel title={title} onClose={onClose}>
        {children}
      </DockedPanel>
    ),
    target,
  );
}

/** The chosen row in the side column: its heading, and a way to close it again. */
function DockedPanel({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  // Closing removes the focused button, so focus returns to where it came from
  // (the row in the list) instead of falling back to the top of the page.
  const cameFrom = useRef<HTMLElement | null>(null);

  return (
    <div
      className="flex flex-col gap-4"
      onFocus={(event) => {
        const from = event.relatedTarget;
        if (from instanceof HTMLElement && !event.currentTarget.contains(from)) {
          cameFrom.current = from;
        }
      }}
    >
      <div className="flex items-start justify-between gap-3">
        <h2 className="min-w-0 py-2 text-title-3 break-words">{title}</h2>
        <button
          type="button"
          onClick={() => {
            onClose();
            cameFrom.current?.focus({ preventScroll: true });
          }}
          className="focus-ring min-h-touch-target shrink-0 rounded-control border-[1.5px] border-line bg-card px-4 text-body font-bold text-ink pressable"
        >
          {t("common.close")}
        </button>
      </div>
      {children}
    </div>
  );
}

function noop() {}
