"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import type { Route } from "next";

import { t } from "@cloxa/i18n";

import { buttonClassName } from "../ui/Button";
import { ListResults, NoResults } from "../ui/ListToolbar";
import { SidePanel, useIsDesktop } from "../ui/SidePanel";
import { DayOffButton } from "./DayOverrideSheet";
import { DayTimeline, type DayTimelineProps } from "./DayTimeline";
import { PersonPanel } from "./PersonPanel";
import {
  DecisionNotice,
  RequestDecisionsProvider,
  useRequestDecisions,
} from "./RequestDecisions";
import { useRequestsPanel } from "./RequestsPanelState";
import type { TodayPerson } from "./today-types";

export interface TodayBoardProps extends Omit<
  DayTimelineProps,
  "selectedId" | "onSelect"
> {
  /** Everybody on the board, also those a status filter hides: the panel's attention cards need them. */
  allPeople: readonly TodayPerson[];
  /** All open requests (the cached count): the tab's badge. */
  totalRequests: number;
  /** The oldest open requests as cards, streamed in by the page under its own Suspense. */
  requestsSlot: ReactNode;
}

type PanelView = "person" | "requests";

/**
 * Vandaag's interactive half: the day timeline and the side panel it fills.
 * Selection is client state only.
 *
 * From 1280px the side column shows what waits (open questions, people with
 * something to check) as long as nobody is chosen; choosing someone shows
 * their day, with tabs to go back and forth. Nothing waits and nobody chosen:
 * no column. Below 1280px the same content opens over the page, by choosing
 * someone or by the "Vragen" button in the title row.
 */
export function TodayBoard(props: TodayBoardProps) {
  // Around the whole board: a typed reason survives looking at somebody.
  return (
    <RequestDecisionsProvider>
      <Board {...props} />
    </RequestDecisionsProvider>
  );
}

function Board({
  allPeople,
  totalRequests,
  requestsSlot,
  ...timeline
}: TodayBoardProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<PanelView>("person");
  const requestsPanel = useRequestsPanel();
  const { outcome, dismiss } = useRequestDecisions();

  // Among everybody, not only the people the filter shows: choosing a status
  // must not close the panel somebody is reading.
  const selected = allPeople.find((person) => person.id === selectedId) ?? null;
  // Another location: the choice is gone, and does not come back with this one.
  if (selectedId !== null && selected === null) setSelectedId(null);
  const flagged = allPeople.filter((person) => person.attentionItems.length > 0);
  const somethingOpen = totalRequests > 0 || flagged.length > 0;
  // After the last decision the panel stays for the line that says so.
  const waiting = somethingOpen || outcome !== null;
  const view: PanelView =
    selected && !(waiting && (tab === "requests" || requestsPanel.open))
      ? "person"
      : "requests";
  // The questions are in the docked column, or below 1280px in the panel once it is open.
  const desktop = useIsDesktop();
  const requestsShown =
    view === "requests" && (desktop || selected !== null || requestsPanel.open);

  // Choosing someone means "show me them": back to the first tab.
  const select = (id: string | null) => {
    // Nothing else waits: that line has been seen, so it keeps no panel around.
    if (!somethingOpen) dismiss();
    setSelectedId(id);
    setTab("person");
    requestsPanel.setOpen(false);
  };

  const requests = (
    <RequestsTab
      totalRequests={totalRequests}
      requestsSlot={requestsSlot}
      flagged={flagged}
      siteScoped={timeline.siteScoped}
    />
  );

  return (
    <>
      {/* Refused after the panel was closed: say it here, or it looks decided. */}
      {outcome && "errorKey" in outcome && !requestsShown ? <DecisionNotice /> : null}
      <ListResults>
        {allPeople.length > 0 && timeline.people.length === 0 ? (
          <NoResults />
        ) : (
          <DayTimeline
            {...timeline}
            selectedId={selected?.id ?? null}
            onSelect={select}
          />
        )}
      </ListResults>
      <SidePanel<PanelView>
        title={
          view === "person" && selected ? selected.name : t("manageToday.tabRequests")
        }
        open={selected !== null || (requestsPanel.open && waiting)}
        onClose={() => select(null)}
        idle={
          waiting
            ? { title: t("manageToday.tabRequests"), content: requests }
            : undefined
        }
        tabs={
          waiting && selected
            ? {
                label: t("manageToday.panelTabsLabel"),
                value: view,
                onChange: (next) => {
                  setTab(next);
                  requestsPanel.setOpen(false);
                },
                tabs: [
                  { value: "person", label: t("manageToday.tabPerson") },
                  {
                    value: "requests",
                    label: t("manageToday.tabRequests"),
                    count: totalRequests,
                  },
                ],
              }
            : undefined
        }
      >
        {view === "person" && selected ? <PersonPanel person={selected} /> : requests}
      </SidePanel>
    </>
  );
}

/** What waits: the oldest open questions, then the people with something to check. */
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
  return (
    <div className="flex flex-col gap-4">
      <DecisionNotice />
      {siteScoped && totalRequests > 0 ? (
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
