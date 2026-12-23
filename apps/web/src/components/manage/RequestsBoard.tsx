"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";

import { t } from "@cloxa/i18n";

import type { RequestModel } from "@/lib/manage/requests";
import { dropFromAddress } from "@/lib/nav/address";

import { Badge, DataHead, DataTable, Td, Th, Tr } from "../ui/DataTable";
import { RowOpen } from "../ui/RowOpen";
import { SidePanel } from "../ui/SidePanel";
import type { ApproveAction, RejectAction } from "./DecisionButtons";
import { RequestCard } from "./RequestCard";

export interface RequestsBoardProps {
  requests: readonly (RequestModel & {
    readonly dayHref: string;
    readonly own: boolean;
  })[];
  approveAction: ApproveAction;
  rejectAction: RejectAction;
  /** The request to show first (from `?vraag=`). */
  focusId?: string | null;
}

// 1024px (`lg`): from there the table is shown, and a row opens the detail.
const TABLE_QUERY = "(min-width: 64rem)";

function subscribeTable(onChange: () => void): () => void {
  const query = window.matchMedia(TABLE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
const hasTable = () => window.matchMedia(TABLE_QUERY).matches;
const noTableOnServer = () => false;

/** "08:30 → 08:00", the change in one line for the table. */
function change(request: RequestModel): string {
  return `${request.was ?? t("manageVragen.noneValue")} ${t("manageVragen.arrow")} ${
    request.wordt ?? t("manageVragen.removedValue")
  }`;
}

/**
 * The Vragen list. From 1024px a table; choosing a row puts its Was/Wordt
 * detail and the decision buttons in the side panel (a sheet below 1280px).
 * Below that: one card per request with the buttons inside. Both are in the
 * markup and CSS picks one, so the first paint is right at every width.
 * Decided requests show their outcome instead of buttons.
 */
export function RequestsBoard({
  requests,
  approveAction,
  rejectAction,
  focusId = null,
}: RequestsBoardProps) {
  const table = useSyncExternalStore(subscribeTable, hasTable, noTableOnServer);
  // Undefined until somebody chooses: then `?vraag=` counts, but only beside
  // the table. The cards are already open, so a phone never gets a sheet. After
  // that it is dropped: coming back does not open a question that was closed.
  const asked = useSearchParams().has("vraag");
  const [chosenId, setChosenId] = useState<string | null | undefined>(undefined);
  const selectedId =
    chosenId === undefined ? (table && asked ? focusId : null) : chosenId;
  const selected = requests.find((request) => request.id === selectedId) ?? null;
  // A filter that removes the chosen request also clears the choice.
  if (selectedId !== null && selected === null) setChosenId(null);
  const choose = (id: string | null) => {
    setChosenId(id);
    dropFromAddress("vraag");
  };

  useEffect(() => {
    if (!focusId || !asked || hasTable()) return;
    document.getElementById(`vraag-${focusId}`)?.scrollIntoView({ block: "start" });
    dropFromAddress("vraag");
  }, [focusId, asked]);

  const pending = requests.some((request) => request.decision === undefined);
  const actions = pending ? { approveAction, rejectAction } : {};

  return (
    <>
      <ul aria-live="polite" className="flex flex-col gap-4 lg:hidden">
        {requests.map((request) => (
          <li
            key={request.id}
            id={`vraag-${request.id}`}
            data-request-item={request.id}
            className="scroll-mt-24"
          >
            <RequestCard
              request={request}
              dayHref={request.dayHref}
              own={request.own}
              {...actions}
            />
          </li>
        ))}
      </ul>

      <div className="@container hidden lg:block">
        <DataTable label={t("manageVragen.heading")}>
          <DataHead>
            <Th>{t("manageVragen.employeeLabel")}</Th>
            <Th>{t("manageVragen.changeColumn")}</Th>
            <Th className="hidden @3xl:table-cell">{t("manageVragen.reasonColumn")}</Th>
            {pending ? null : <Th>{t("manageVragen.decisionColumn")}</Th>}
            <Th>
              <span className="sr-only">{t("ui.view")}</span>
            </Th>
          </DataHead>
          <tbody aria-live="polite">
            {requests.map((request) => {
              const isSelected = request.id === selected?.id;
              return (
                <Tr
                  key={request.id}
                  selected={isSelected}
                  onSelect={() => choose(isSelected ? null : request.id)}
                >
                  <Td>
                    <span className="block font-bold">{request.employeeName}</span>
                    <span className="block text-footnote text-ink-2">
                      {request.dayLabel}
                    </span>
                  </Td>
                  <Td>
                    <span className="block">{request.kindLabel}</span>
                    <span className="block text-footnote text-ink-2 tabular-nums">
                      {change(request)}
                    </span>
                  </Td>
                  <Td className="hidden max-w-64 @3xl:table-cell">
                    <span className="line-clamp-2 text-subhead break-words text-ink-2">
                      {request.reason ?? t("common.none")}
                    </span>
                  </Td>
                  {request.decision ? (
                    <Td>
                      <Badge
                        tone={request.decision.tone === "working" ? "forest" : "danger"}
                      >
                        {request.decision.statusLabel}
                      </Badge>
                    </Td>
                  ) : null}
                  <Td align="right">
                    <span data-request-item={request.id}>
                      <RowOpen
                        label={t("ui.viewNamed", {
                          name: `${request.employeeName}, ${request.dayLabel}`,
                        })}
                        open={isSelected}
                        onToggle={() => choose(isSelected ? null : request.id)}
                      />
                    </span>
                  </Td>
                </Tr>
              );
            })}
          </tbody>
        </DataTable>
      </div>

      <SidePanel
        // The card below already starts with the person's name.
        title={t("manageVragen.detailHeading")}
        itemKey={selected?.id}
        open={selected !== null}
        onClose={() => choose(null)}
      >
        {selected ? (
          <RequestCard
            key={selected.id}
            request={selected}
            dayHref={selected.dayHref}
            own={selected.own}
            surface="soft"
            {...actions}
          />
        ) : null}
      </SidePanel>
    </>
  );
}
