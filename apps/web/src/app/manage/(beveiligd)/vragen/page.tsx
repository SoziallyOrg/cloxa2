import { CircleCheck, Inbox } from "lucide-react";
import { z } from "zod";

import { t } from "@cloxa/i18n";

import {
  DecisionNotice,
  RequestDecisionsProvider,
} from "@/components/manage/RequestDecisions";
import { RequestsBoard } from "@/components/manage/RequestsBoard";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  ListMore,
  ListNav,
  ListResults,
  ListToolbar,
  NoResults,
  type ToolbarFilter,
} from "@/components/ui/ListToolbar";
import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import { SegmentNav } from "@/components/ui/SegmentNav";
import { requireManager } from "@/lib/auth/context";
import { nowMs } from "@/lib/clock/now";
import { listHref, pageLimit, parseListParams } from "@/lib/list/filter-state";
import { employeeHref } from "@/lib/manage/correction-link";
import { loadRequests } from "@/lib/manage/requests";
import {
  QUESTIONS_MAX_PAGES,
  QUESTIONS_SPEC,
  type OverviewState,
} from "@/lib/manage/overviews";
import { previewHold } from "@/lib/preview";
import { allPages } from "@/lib/supabase/paginate";
import { createClient } from "@/lib/supabase/server";

import { approveCorrectionAction, rejectCorrectionAction } from "./actions";
import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle("manageVragen.heading");

const PAGE_SIZE = 30;

export default async function ManageVragenPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await requireManager();
  await previewHold();
  const supabase = await createClient();
  const params = await searchParams;
  const values = parseListParams(QUESTIONS_SPEC, params);
  const tab = values.tab === "decided" ? "decided" : "pending";
  // "Besluit" only exists on the decided tab.
  const decision =
    tab === "decided" ? (values.besluit as "approved" | "rejected" | null) : null;
  const organizationId = context.membership.organizationId;

  const { data: siteRows, error: sitesError } = await supabase
    .from("sites")
    .select("id, name")
    .eq("organization_id", organizationId)
    .eq("active", true)
    .order("name");
  if (sitesError) throw new Error(`sites_unavailable:${sitesError.code}`);
  const siteId =
    values.site && siteRows.some((site) => site.id === values.site)
      ? values.site
      : null;

  // A site means "the people assigned there": their requests, filtered in the query.
  let employeeIds: string[] | undefined;
  if (siteId) {
    const assigned = await allPages<{ employee_id: string | null }>(
      "site_assignments",
      (from, to) =>
        supabase
          .from("site_assignments")
          .select("employee_id")
          .eq("organization_id", organizationId)
          .eq("site_id", siteId)
          .not("employee_id", "is", null)
          .order("id")
          .range(from, to),
    );
    employeeIds = assigned.flatMap((row) => (row.employee_id ? [row.employee_id] : []));
  }

  const shownLimit = tab === "decided" ? PAGE_SIZE * Number(values.meer ?? 1) : null;
  const loaded = await loadRequests(supabase, organizationId, tab, {
    ...(tab === "decided" ? { limit: pageLimit(values.meer ?? null, PAGE_SIZE) } : {}),
    ...(employeeIds ? { employeeIds } : {}),
    ...(values.type ? { kind: values.type } : {}),
    ...(decision ? { decision } : {}),
  });
  const hasMore = shownLimit !== null && loaded.length > shownLimit;
  const requests = shownLimit === null ? loaded : loaded.slice(0, shownLimit);
  const filtered = siteId !== null || values.type !== null || decision !== null;

  // This list as it is now: where "Bekijk dag" leads back to.
  const here = {
    place: "vragen",
    filters: { ...values, tab, site: siteId, besluit: decision },
  } satisfies OverviewState;
  const rows = requests.map((request) => ({
    ...request,
    dayHref: employeeHref(request.employeeId, here, { tot: request.dayKey }),
    // Only an owner decides their own question; the card says so to the others.
    own:
      context.membership.role !== "owner" && request.employeeId === context.employeeId,
  }));
  const vraagRaw = Array.isArray(params.vraag) ? params.vraag[0] : params.vraag;
  const vraagId = z.uuid().safeParse(vraagRaw).success ? (vraagRaw as string) : null;

  const filters: ToolbarFilter[] = [
    ...(siteRows.length > 1
      ? [
          {
            kind: "select" as const,
            key: "site",
            label: t("manage.siteFilterLabel"),
            allLabel: t("manage.siteFilterAll"),
            options: siteRows.map((site) => ({ value: site.id, label: site.name })),
            primary: true,
          },
        ]
      : []),
    {
      kind: "select",
      key: "type",
      label: t("manageVragen.filterType"),
      allLabel: t("manageVragen.filterTypeAll"),
      options: [
        { value: "add", label: t("manageVragen.kindAdd") },
        { value: "adjust", label: t("manageVragen.kindAdjust") },
        { value: "remove", label: t("manageVragen.kindRemove") },
      ],
    },
    ...(tab === "decided"
      ? [
          {
            kind: "select" as const,
            key: "besluit",
            label: t("manageVragen.filterDecision"),
            allLabel: t("manageVragen.filterDecisionAll"),
            options: [
              { value: "approved", label: t("manageVragen.decisionApproved") },
              { value: "rejected", label: t("manageVragen.decisionRejected") },
            ],
          },
        ]
      : []),
  ];

  // The site and the type stay when switching; "Besluit" only exists on one tab.
  const tabHref = (next: "pending" | "decided") =>
    listHref(
      "/manage/vragen",
      QUESTIONS_SPEC,
      { ...values, site: siteId, besluit: null },
      {
        tab: next,
      },
    );
  const tabs = [
    { value: "pending", label: t("manageVragen.tabOpen"), href: tabHref("pending") },
    { value: "decided", label: t("manageVragen.tabDecided"), href: tabHref("decided") },
  ] as const;

  return (
    <PageContent>
      <RequestDecisionsProvider>
        <NavBar title={t("manageVragen.heading")} refresh={{ at: nowMs() }} />
        <div className="flex flex-col gap-5 px-gutter pb-10 md:px-gutter-desktop">
          <SegmentNav label={t("manageVragen.tabsLabel")} options={tabs} value={tab}>
            <ListNav
              basePath="/manage/vragen"
              spec={QUESTIONS_SPEC}
              values={here.filters}
              filterKeys={["site", "type", "besluit"]}
              keep={{}}
            >
              <ListToolbar
                filters={filters}
                count={
                  requests.length === 0
                    ? null
                    : [
                        t("list.countRequests", { count: requests.length }),
                        hasMore ? t("list.hasMore") : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")
                }
              />
              <DecisionNotice />
              <ListResults>
                {requests.length === 0 ? (
                  filtered ? (
                    <NoResults kind="items" />
                  ) : (
                    <div className="rounded-card bg-card shadow-card">
                      {tab === "pending" ? (
                        <EmptyState
                          icon={CircleCheck}
                          title={t("manageVragen.emptyOpenTitle")}
                          body={t("manageVragen.emptyOpenBody")}
                        />
                      ) : (
                        <EmptyState
                          icon={Inbox}
                          title={t("manageVragen.emptyDecided")}
                          body={t("manageVragen.emptyDecidedBody")}
                        />
                      )}
                    </div>
                  )
                ) : (
                  <RequestsBoard
                    requests={rows}
                    focusId={vraagId}
                    approveAction={approveCorrectionAction}
                    rejectAction={rejectCorrectionAction}
                  />
                )}
              </ListResults>
              {tab === "decided" ? (
                <ListMore
                  countKey="meer"
                  max={QUESTIONS_MAX_PAGES}
                  shown={requests.length}
                  hasMore={hasMore}
                />
              ) : null}
            </ListNav>
          </SegmentNav>
        </div>
      </RequestDecisionsProvider>
    </PageContent>
  );
}
