"use client";

import { t } from "@cloxa/i18n";

import { SidePanel } from "../ui/SidePanel";
import { SkeletonPanel, SkeletonRegion } from "../ui/Skeleton";
import { usePendingRequests } from "./PendingRequests";

/**
 * Vandaag's side column while the page loads: there when questions wait (the
 * frame's count knows that already), so the page keeps its width when the
 * content arrives. Nothing waits, no column.
 */
export function SkeletonRequestsPanel() {
  const waiting = usePendingRequests();
  if (waiting === 0) return null;
  return (
    <SidePanel
      title={t("manageToday.tabRequests")}
      idle={{
        title: t("manageToday.tabRequests"),
        content: (
          <SkeletonRegion>
            <SkeletonPanel cards={Math.min(waiting, 2)} />
          </SkeletonRegion>
        ),
      }}
    >
      {null}
    </SidePanel>
  );
}
