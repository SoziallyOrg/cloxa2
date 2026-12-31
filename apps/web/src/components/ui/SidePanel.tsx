"use client";

import {
  createContext,
  use,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import { t } from "@cloxa/i18n";

import { EditPanel } from "./EditPanel";
import { PanelTabs, type PanelTabsProps } from "./PanelTabs";
import { SkeletonPanel, SkeletonRegion } from "./Skeleton";

/** Where the side column's content goes; `null` until the frame has mounted. */
const SidePanelContext = createContext<HTMLElement | null | undefined>(undefined);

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
 * Main column plus the 330px side panel, docked from 1280px (docs/design.md).
 *
 * The column is there exactly while the page holds a `SidePanel` with
 * something to show: that one leaves a marker in the page and CSS does the
 * rest (`:has`). So it is right in the server's HTML already, the page never
 * changes width when React starts, and without content there is no column at
 * all: the list has the full width. It comes and goes at once, together with
 * the list's new width; a fade would only make that change look slow.
 */
export function SidePanelHost({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);

  return (
    <SidePanelContext value={target}>
      <div className="group/frame flex min-w-0 flex-1">
        {children}
        <aside
          aria-label={t("shell.sidePanelLabel")}
          className="sticky top-0 hidden h-dvh w-side-panel shrink-0 overflow-y-auto border-l border-line bg-card p-5 xl:group-has-[[data-side-panel]]/frame:block print:hidden"
        >
          <div ref={setTarget} className="peer" />
          {/* The server cannot fill the column (a portal): placeholders until React has. */}
          <div className="peer-not-empty:hidden">
            <SkeletonRegion>
              <SkeletonPanel heading />
            </SkeletonRegion>
          </div>
        </aside>
      </div>
    </SidePanelContext>
  );
}

type SidePanelTabs<V extends string> = Omit<PanelTabsProps<V>, "idPrefix">;

export interface SidePanelProps<V extends string = string> {
  /** The panel's heading: what was chosen ("Jan Janssens"). */
  title: string;
  /** Which item it shows, when the title does not tell them apart. */
  itemKey?: string | undefined;
  /** Whether something is chosen. */
  open?: boolean;
  onClose?: () => void;
  /** Docked column only: tabs above the heading (Vandaag). */
  tabs?: SidePanelTabs<V> | undefined;
  /**
   * Docked column only: what it shows while nothing is chosen, e.g. the open
   * questions on Vandaag. Leave out when there is nothing to show: then there
   * is no column until something is chosen.
   */
  idle?: { title: string; content: ReactNode } | undefined;
  children: ReactNode;
}

/**
 * Context for the current choice. Wide desktop (>= 1280px): in the side column,
 * which takes no space until there is something in it. Below that: the same
 * content in an `EditPanel` (a drawer, or a full screen on phones). Both have
 * the title and "Sluiten", and close with Esc.
 * Rendered in one place only, so ids and form fields never double up.
 */
export function SidePanel<V extends string = string>({
  title,
  itemKey,
  open = false,
  onClose = noop,
  tabs,
  idle,
  children,
}: SidePanelProps<V>) {
  const target = use(SidePanelContext);
  if (target === undefined) {
    throw new Error("SidePanel needs a SidePanelHost (the app frame)");
  }
  const desktop = useIsDesktop();
  // Makes `SidePanelHost` show the column; server-rendered too.
  const marker =
    open || idle ? <span hidden data-side-panel="" aria-hidden="true" /> : null;

  if (!desktop) {
    return (
      <>
        {marker}
        <EditPanel open={open} onClose={onClose} title={title}>
          {children}
        </EditPanel>
      </>
    );
  }

  const docked = open ? (
    <DockedPanel title={title} itemKey={itemKey} tabs={tabs} onClose={onClose}>
      {children}
    </DockedPanel>
  ) : idle ? (
    <DockedPanel title={idle.title}>{idle.content}</DockedPanel>
  ) : null;
  return (
    <>
      {marker}
      {docked && target ? createPortal(docked, target) : null}
    </>
  );
}

/** The side column's content: its heading, and a way to close it when something is chosen. */
function DockedPanel<V extends string>({
  title,
  itemKey,
  tabs,
  onClose,
  children,
}: {
  title: string;
  itemKey?: string | undefined;
  tabs?: SidePanelTabs<V> | undefined;
  onClose?: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const idPrefix = useId();
  // The row that opened the panel, or opened this content in it. Closing removes
  // the focused button, and without this focus falls back to the top of the page.
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const focused = document.activeElement;
    if (
      focused instanceof HTMLElement &&
      focused !== document.body &&
      !ref.current?.contains(focused)
    ) {
      opener.current = focused;
    }
  }, [title, itemKey]);

  useEffect(() => {
    if (!onClose) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // A dialog or popover handles its own Esc, and in a field it belongs to the field.
      if (document.querySelector("dialog[open], [popover]:popover-open")) return;
      const target = event.target;
      if (target instanceof Element && target.closest("input, textarea, select")) {
        return;
      }
      const hadFocus = ref.current?.contains(document.activeElement) ?? false;
      onClose();
      if (hadFocus) opener.current?.focus({ preventScroll: true });
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div ref={ref} className="flex flex-col gap-4">
      {tabs ? <PanelTabs {...tabs} idPrefix={idPrefix} /> : null}
      <div className="flex items-start justify-between gap-3">
        <h2 className="min-w-0 py-2 text-title-3 break-words">{title}</h2>
        {onClose ? (
          <button
            type="button"
            onClick={() => {
              onClose();
              opener.current?.focus({ preventScroll: true });
            }}
            className="focus-ring min-h-touch-target shrink-0 rounded-control border-[1.5px] border-line bg-card px-4 text-body font-bold text-ink pressable hover:bg-fill"
          >
            {t("common.close")}
          </button>
        ) : null}
      </div>
      {tabs ? (
        <div
          role="tabpanel"
          id={`${idPrefix}-panel`}
          aria-labelledby={`${idPrefix}-tab-${tabs.value}`}
        >
          {children}
        </div>
      ) : (
        children
      )}
    </div>
  );
}

function noop() {}
