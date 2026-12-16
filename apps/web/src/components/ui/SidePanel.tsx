"use client";

import {
  createContext,
  use,
  useCallback,
  useEffect,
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
  /** The panel's title when it is a drawer or full screen (below 1280px). */
  title: string;
  /** Below 1280px only: whether the panel is open (e.g. a person is selected). Ignored on desktop. */
  sheetOpen?: boolean;
  onSheetClose?: () => void;
  /**
   * Nothing to show yet (no selection). On desktop the column then takes no
   * space at all, so the list gets the full width; it slides in on a choice.
   */
  empty?: boolean;
  children: ReactNode;
}

/**
 * Context for the current selection (`empty` while there is none). Wide desktop (>= 1280px): rendered in the
 * side panel. Below that: the same content in an `EditPanel` (a drawer, or a full screen
 * on phones), opened by the page.
 * Rendered in one place only, so ids and form fields never double up.
 */
export function SidePanel({
  title,
  sheetOpen = false,
  onSheetClose,
  empty = false,
  children,
}: SidePanelProps) {
  const context = use(SidePanelContext);
  if (!context) throw new Error("SidePanel needs a SidePanelHost (the app frame)");
  const { target, register } = context;
  const desktop = useSyncExternalStore(subscribeDesktop, isDesktop, noDesktopOnServer);

  const shown = desktop && !empty;
  useEffect(() => (shown ? register() : undefined), [register, shown]);

  if (desktop) return target && !empty ? createPortal(children, target) : null;
  return (
    <EditPanel open={sheetOpen} onClose={onSheetClose ?? noop} title={title}>
      {children}
    </EditPanel>
  );
}

function noop() {}
