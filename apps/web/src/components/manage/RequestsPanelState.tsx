"use client";

import { createContext, use, useState, type ReactNode } from "react";

import { t } from "@cloxa/i18n";

import { CountBadge } from "../ui/CountBadge";
import { cx } from "../ui/cx";

interface RequestsPanelValue {
  open: boolean;
  setOpen: (open: boolean) => void;
}

const RequestsPanelContext = createContext<RequestsPanelValue | null>(null);

/**
 * Lets the title row's "Vragen n" button and the board share one flag: below
 * 1280px the open questions are in a panel, and this opens it.
 */
export function RequestsPanelProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <RequestsPanelContext value={{ open, setOpen }}>{children}</RequestsPanelContext>
  );
}

export function useRequestsPanel(): RequestsPanelValue {
  const value = use(RequestsPanelContext);
  if (!value) throw new Error("useRequestsPanel needs a RequestsPanelProvider");
  return value;
}

/**
 * "Vragen 2" in the title row, only below 1280px (from there the side column
 * shows them) and only when something waits.
 */
export function RequestsPanelButton({ count }: { count: number }) {
  const { setOpen } = useRequestsPanel();
  if (count <= 0) return null;
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={() => setOpen(true)}
      className={cx(
        "focus-ring inline-flex min-h-bar-button items-center justify-center gap-2 rounded-control border-[1.5px] border-line bg-card px-4 text-body font-bold text-ink pressable hover:bg-fill xl:hidden",
      )}
    >
      {t("manageToday.tabRequests")}
      <CountBadge count={count} />
    </button>
  );
}
