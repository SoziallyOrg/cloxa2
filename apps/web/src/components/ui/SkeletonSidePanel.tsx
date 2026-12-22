"use client";

import type { ReactNode } from "react";

import { t } from "@cloxa/i18n";

import { SidePanel } from "./SidePanel";

/**
 * Fills the docked detail column while a page loads, through the same portal
 * the real page uses (`SidePanel`), so the column shows placeholders instead
 * of its empty hint. Below 1280px the panel is a closed sheet: nothing shows.
 * The real page's `SidePanel` takes over when it mounts.
 */
export function SkeletonSidePanel({ children }: { children: ReactNode }) {
  return (
    <SidePanel title={t("ui.loadingContent")} pinned>
      {children}
    </SidePanel>
  );
}
