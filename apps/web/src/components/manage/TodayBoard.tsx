"use client";

import { useId, useState, type ReactNode } from "react";
import Link from "next/link";
import type { Route } from "next";
import { CircleCheck } from "lucide-react";

import { t } from "@cloxa/i18n";

import { activePanelTab, type PanelTabId } from "@/lib/manage/today-board";

import { buttonClassName } from "../ui/Button";
import { PanelTabs } from "../ui/PanelTabs";
import { SidePanel } from "../ui/SidePanel";
import { NoResults } from "../ui/ListToolbar";
import { DayOffButton } from "./DayOverrideSheet";
import { DayTimeline, type DayTimelineProps } from "./DayTimeline";
import { PersonPanel } from "./PersonPanel";
import { useRequestsPanel } from "./RequestsPanelState";
import type { TodayPerson } from "./today-types";

export interface TodayBoardProps extends Omit<
  DayTimelineProps,
  "selectedId" | "onSelect"
> {
  /** Everybody on the board, also those a status filter hides: the panel's attention cards need them. */
  allPeople: readonly TodayPerson[];
  /** A site is chosen: the open requests are still the whole organization's. */
  siteScoped: boolean;
  /** All open requests (the cached count): the tab's badge and its empty state. */
  totalRequests: number;
  /** The oldest open requests as cards, streamed in by the page under its own Suspense. */
  requestsSlot: ReactNode;
}

/**
 * Vandaag's interactive half: the day timeline and the side panel it fills.
 * Selection is client state only. From 1280px: the panel in the right column
 * with two tabs. Below: the same content in a sheet, opened by choosing someone
 * or by the "Aanvragen" button in the title row.
 */
export function TodayBoard({
  allPeople,
  siteScoped,
  totalRequests,
  requestsSlot,
  ...timeline
}: TodayBoardProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [choice, setChoice] = useState<PanelTabId | null>(null);
  const idPrefix = useId();
  const requestsPanel = useRequestsPanel();

  const selected = timeline.people.find((person) => person.id === selectedId) ?? null;
  const flagged = allPeople.filter((person) => person.attentionItems.length > 0);
  const tab = activePanelTab({
    choice,
    selectedId: selected?.id ?? null,
    pendingCount: totalRequests,
    flaggedCount: flagged.length,
  });

  // Choosing someone means "show me them": drop an earlier tab choice.
  const select = (id: string | null) => {
    setSelectedId(id);
    setChoice(null);
  };

  return (
    <>
      {allPeople.length > 0 && timeline.people.length === 0 ? (
        <NoResults />
      ) : (
        <DayTimeline
          {...timeline}
          selectedId={selected?.id ?? null}
          onSelect={select}
        />
      )}
      <SidePanel
        title={selected?.name ?? t("manageToday.panelTitle")}
        pinned
        open={selected !== null || requestsPanel.open}
        onClose={() => {
          select(null);
          requestsPanel.setOpen(false);
        }}
      >
        <div className="flex flex-col gap-5">
          <PanelTabs
            label={t("manageToday.panelTabsLabel")}
            idPrefix={idPrefix}
            value={tab}
            onChange={setChoice}
            tabs={[
              { value: "person", label: t("manageToday.tabPerson") },
              {
                value: "requests",
                label: t("manageToday.tabRequests"),
                count: totalRequests,
              },
            ]}
          />
          <div
            role="tabpanel"
            id={`${idPrefix}-panel`}
            aria-labelledby={`${idPrefix}-tab-${tab}`}
          >
            {tab === "person" ? (
              selected ? (
                <PersonPanel person={selected} />
              ) : (
                <p className="text-callout text-ink-2">{t("manageToday.personHint")}</p>
              )
            ) : (
              <RequestsTab
                totalRequests={totalRequests}
                requestsSlot={requestsSlot}
                flagged={flagged}
                siteScoped={siteScoped}
              />
            )}
          </div>
        </div>
      </SidePanel>
    </>
  );
}

function RequestsTab({
  totalRequests,
  requestsSlot,
  flagged,
  siteScoped,
}: {
  totalRequests: number;
  requestsSlot: ReactNode;
  flagged: readonly TodayPerson[];
  siteScoped: boolean;
}) {
  if (totalRequests === 0 && flagged.length === 0) {
    return (
      <div className="flex flex-col items-start gap-2 py-4">
        <CircleCheck
          aria-hidden="true"
          className="size-8 text-forest"
          strokeWidth={1.5}
        />
        <p className="text-callout font-semibold">{t("manageVragen.emptyOpenTitle")}</p>
        <p className="text-subhead text-ink-2">{t("manageVragen.emptyOpenBody")}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {siteScoped ? (
        <p className="text-subhead text-ink-2">{t("manageToday.requestsScopeNote")}</p>
      ) : null}
      {totalRequests > 0 ? requestsSlot : null}
      {flagged.map((person) => (
        <div
          key={person.id}
          className="flex flex-col gap-2 rounded-card bg-danger-tint p-4 text-danger-tint-ink"
        >
          <h3 className="text-headline break-words">{person.name}</h3>
          {person.attentionItems.map((item) => (
            <div key={item.id} className="flex flex-col gap-2">
              <p className="text-subhead">{item.label}</p>
              <Link
                href={item.href as Route}
                aria-label={t("manage.actionFor", {
                  action: item.action,
                  name: person.name,
                  label: item.label,
                })}
                className={buttonClassName(
                  item.fix ? "danger" : "secondary",
                  "sm",
                  true,
                )}
              >
                {item.action}
              </Link>
              {item.dayOff ? (
                <DayOffButton
                  employeeId={item.dayOff.employeeId}
                  employeeName={person.name}
                  date={item.dayOff.date}
                />
              ) : null}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
