import Link from "next/link";
import { MessageSquare } from "lucide-react";

import { formatBrusselsDate, formatBrusselsShortDate, t } from "@cloxa/i18n";

import {
  requestChanges,
  type TargetEvent,
} from "@/components/employee/request-changes";
import { MarkAnswersSeen } from "@/components/employee/NewAnswer";
import { RequestsList, type RequestRow } from "@/components/employee/RequestsList";
import { buttonClassName } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { List } from "@/components/ui/List";
import {
  ListMore,
  ListNav,
  ListResults,
  ListToolbar,
  NoResults,
} from "@/components/ui/ListToolbar";
import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import type { StatusTone } from "@/components/ui/StatusLine";
import { requireEmployeeArea } from "@/lib/auth/context";
import { nowMs } from "@/lib/clock/now";
import { pageLimit, parseListParams, type ListSpec } from "@/lib/list/filter-state";
import { previewHold } from "@/lib/preview";
import { createClient } from "@/lib/supabase/server";

import { withdrawCorrectionAction } from "../actions";
import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle("questions.heading");

const STATUS_LABEL_KEY = {
  pending: "questions.statusPending",
  approved: "questions.statusApproved",
  rejected: "questions.statusRejected",
  withdrawn: "questions.statusWithdrawn",
} as const;

const STATUS_TONE: Record<keyof typeof STATUS_LABEL_KEY, StatusTone> = {
  pending: "break",
  approved: "working",
  rejected: "danger",
  withdrawn: "off",
};

const KIND_LABEL_KEY = {
  add: "correctionForm.kindAdd",
  adjust: "correctionForm.kindAdjust",
  remove: "correctionForm.kindRemove",
} as const;

const PAGE_SIZE = 30;
const MAX_PAGES = 10;

/** `?status=` and "meer tonen": fixed words only. */
const VRAGEN_SPEC = {
  status: {
    kind: "enum",
    values: ["open", "approved", "rejected", "withdrawn", "manager"],
  },
  meer: { kind: "count", max: MAX_PAGES },
} as const satisfies ListSpec;

function statusKey(status: string): keyof typeof STATUS_LABEL_KEY {
  return status in STATUS_LABEL_KEY
    ? (status as keyof typeof STATUS_LABEL_KEY)
    : "pending";
}

export default async function QuestionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await requireEmployeeArea();
  await previewHold();
  const supabase = await createClient();
  const values = parseListParams(VRAGEN_SPEC, await searchParams);
  const filter = values.status ?? null;

  // The filter is part of the query, before the limit; the id breaks ties so
  // "meer tonen" never repeats or skips a question. The five choices exclude
  // each other: a change by the manager is not also "goedgekeurd".
  let query = supabase
    .from("correction_requests")
    .select(
      "id, kind, status, origin, reason, decision_note, decided_at, created_at, proposed, target_event_ids",
    )
    .eq("organization_id", context.membership.organizationId)
    .eq("employee_id", context.employeeId);
  if (filter === "manager") query = query.eq("origin", "manager");
  else if (filter !== null) {
    query = query
      .neq("origin", "manager")
      .eq("status", filter === "open" ? "pending" : filter);
  }
  const [{ data: loaded, error }, { data: latestRows, error: latestError }] =
    await Promise.all([
      query
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(pageLimit(values.meer, PAGE_SIZE)),
      // Whatever the filter: the newest answer decides what counts as "seen"
      // (the same question as the frame's marker, `app/app/layout`).
      supabase
        .from("correction_requests")
        .select("decided_at")
        .eq("organization_id", context.membership.organizationId)
        .eq("employee_id", context.employeeId)
        .neq("origin", "manager")
        .neq("status", "pending")
        .not("decided_at", "is", null)
        .order("decided_at", { ascending: false })
        .limit(1),
    ]);
  if (error) throw new Error(`correction_requests_unavailable:${error.code}`);
  if (latestError) {
    throw new Error(`correction_requests_unavailable:${latestError.code}`);
  }
  const shownLimit = PAGE_SIZE * Number(values.meer ?? 1);
  const hasMore = loaded.length > shownLimit;
  const requests = loaded.slice(0, shownLimit);

  // The registrations the requests point at, so "Was" can show the old time (own rows, under RLS).
  const targetIds = [
    ...new Set(requests.flatMap((request) => request.target_event_ids)),
  ];
  const { data: targetRows, error: targetsError } =
    targetIds.length === 0
      ? { data: [], error: null }
      : await supabase
          .from("clock_events")
          .select("id, type, occurred_at")
          .in("id", targetIds);
  if (targetsError) throw new Error(`clock_events_unavailable:${targetsError.code}`);
  const targetEvents: TargetEvent[] = targetRows.map((row) => ({
    id: row.id,
    type: row.type,
    occurredAt: row.occurred_at,
  }));

  const rows: RequestRow[] = requests.map((request) => {
    const key = statusKey(request.status);
    const kind =
      request.kind in KIND_LABEL_KEY
        ? KIND_LABEL_KEY[request.kind as keyof typeof KIND_LABEL_KEY]
        : null;
    const date = formatBrusselsDate(new Date(request.created_at));
    const { changes, dayLabel } = requestChanges({
      kind: request.kind,
      proposed: request.proposed,
      targetEventIds: request.target_event_ids,
      targetEvents,
    });
    const fromManager = request.origin === "manager";
    return {
      id: request.id,
      fromManager,
      title: fromManager ? t("questions.managerOrigin") : kind ? t(kind) : date,
      date,
      shortDate: formatBrusselsShortDate(new Date(request.created_at)),
      statusLabel: t(STATUS_LABEL_KEY[key]),
      statusTone: STATUS_TONE[key],
      pending: request.status === "pending",
      reason: request.reason || null,
      managerNote: request.decision_note || null,
      changes,
      dayLabel,
    };
  });

  // Same rule as the layout: the newest decision that is no longer pending.
  const latestDecidedAt = latestRows[0]?.decided_at ?? null;

  const newRequest = (
    <Link href="/app/vragen/nieuw" className={buttonClassName("primary", "md", true)}>
      {t("questions.newRequest")}
    </Link>
  );

  return (
    <PageContent className="flex flex-1 flex-col">
      <MarkAnswersSeen
        employeeId={context.employeeId}
        latestDecidedAt={latestDecidedAt}
      />
      <div className="flex flex-1 flex-col">
        <NavBar
          title={t("questions.heading")}
          refresh={{ at: nowMs() }}
          trailing={
            rows.length > 0 || filter !== null ? (
              <span className="hidden md:inline-flex">
                <Link
                  href="/app/vragen/nieuw"
                  className={buttonClassName("primary", "md")}
                >
                  {t("questions.newRequest")}
                </Link>
              </span>
            ) : null
          }
        />
        {rows.length === 0 && filter === null ? (
          <div className="flex flex-1 flex-col justify-center pb-10">
            <EmptyState
              icon={MessageSquare}
              title={t("questions.empty")}
              body={t("questions.emptyBody")}
              action={newRequest}
            />
          </div>
        ) : (
          <>
            <ListNav
              basePath="/app/vragen"
              spec={VRAGEN_SPEC}
              values={values}
              filterKeys={["status"]}
            >
              <div className="flex flex-col gap-4 px-gutter pb-5 md:px-gutter-desktop">
                <ListToolbar
                  filters={[
                    {
                      kind: "select",
                      key: "status",
                      label: t("questions.filterStatus"),
                      allLabel: t("questions.filterAll"),
                      options: [
                        { value: "open", label: t("questions.statusPending") },
                        { value: "approved", label: t("questions.statusApproved") },
                        { value: "rejected", label: t("questions.statusRejected") },
                        { value: "withdrawn", label: t("questions.statusWithdrawn") },
                        { value: "manager", label: t("questions.filterManager") },
                      ],
                      primary: true,
                    },
                  ]}
                  count={
                    rows.length === 0
                      ? null
                      : [
                          t("list.countRequests", { count: rows.length }),
                          hasMore ? t("list.hasMore") : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")
                  }
                />
              </div>
              <ListResults>
                {/* Stays when a filter leaves none, so "ingetrokken" can still be said. */}
                <List className="pb-6">
                  <RequestsList
                    employeeId={context.employeeId}
                    rows={rows}
                    empty={<NoResults kind="items" />}
                    withdrawAction={withdrawCorrectionAction}
                  />
                </List>
              </ListResults>
              <div className="px-gutter pb-6 md:px-gutter-desktop">
                <ListMore
                  countKey="meer"
                  max={MAX_PAGES}
                  shown={rows.length}
                  hasMore={hasMore}
                />
              </div>
            </ListNav>
            <div className="sticky above-tab-bar mt-auto bg-paper px-gutter pt-2 pb-4 md:hidden">
              {newRequest}
            </div>
          </>
        )}
      </div>
    </PageContent>
  );
}
