import {
  formatBrusselsDate,
  formatBrusselsTime,
  t,
  type CatalogKey,
} from "@cloxa/i18n";
import { interimAgency } from "@cloxa/modules";

import { Suspense } from "react";

import { ChevronDown, Download, FileDown } from "lucide-react";

import { ExportForm } from "@/components/exports/ExportForm";
import { ExportTabs } from "@/components/exports/ExportTabs";
import {
  ExportFormSkeleton,
  ExportHistorySkeleton,
} from "@/components/exports/ExportSkeletons";
import { buttonClassName } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  ListMore,
  ListNav,
  ListResults,
  ListToolbar,
  NoResults,
  type ToolbarFilter,
} from "@/components/ui/ListToolbar";
import { DataHead, DataTable, Td, Th, Tr } from "@/components/ui/DataTable";
import { ListItem, Section } from "@/components/ui/List";
import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import { PartBoundary } from "@/components/ui/PartBoundary";
import { requireManager } from "@/lib/auth/context";
import {
  pageLimit,
  parseListParams,
  type ListSpec,
  type ListValues,
} from "@/lib/list/filter-state";
import { previewHold } from "@/lib/preview";
import { nowMs } from "@/lib/clock/now";
import { periodQuickPicks } from "@/lib/exports/brussels";
import { loadExportableSites } from "@/lib/exports/load";
import { loadEnabledModules } from "@/lib/modules/load";
import { EXPORT_FORMAT_V2 } from "@/lib/exports/content";
import { DEV_UNSIGNED_KEY_ID } from "@/lib/exports/signing";
import { createClient } from "@/lib/supabase/server";

import { createExportAction } from "./actions";
import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle("exports.heading");

const PAGE_SIZE = 50;
const MAX_PAGES = 10;

/** History filters: the covered period and a site (an id). Newest first, always. */
const EXPORTS_SPEC = {
  site: { kind: "id" },
  from: { kind: "date" },
  to: { kind: "date" },
  meer: { kind: "count", max: MAX_PAGES },
} as const satisfies ListSpec;

interface CheckFile {
  segment: string;
  label: CatalogKey;
  explain: CatalogKey;
}

function dateLabel(day: string): string {
  // Noon UTC is the same calendar day in Brussels all year round.
  return formatBrusselsDate(new Date(`${day}T12:00:00Z`));
}

/** PostgREST returns bytea as `\x<hex>`. */
function shortHash(bytea: string): string {
  return bytea.replace(/^\\x/, "").slice(0, 12);
}

/** Distinct agency names, sorted, from the interim data the caller can read. */
async function loadAgencies(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
): Promise<string[]> {
  // Explicit organisation: someone in two organisations is allowed to read both
  // (RLS), but must only be offered the agencies of the active one.
  const { data, error } = await supabase
    .from("employee_module_data")
    .select("data")
    .eq("organization_id", organizationId)
    .eq("module", "interim");
  if (error) throw new Error(`employee_module_data_unavailable:${error.code}`);
  const names = new Set<string>();
  for (const row of data) {
    const name = interimAgency(row.data);
    if (name !== null) names.add(name);
  }
  return [...names].sort((a, b) => a.localeCompare(b, "nl-BE"));
}

export default async function ManageExportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await requireManager();
  await previewHold();
  const supabase = await createClient();
  const values = parseListParams(EXPORTS_SPEC, await searchParams);
  const organizationId = context.membership.organizationId;

  // The exportable sites are shared by both blocks. The form (modules and
  // agencies) and the history (rows and creators) each read their own data
  // under their own Suspense, so the form is there before the history is.
  // Never select content here: it is only served through the audited download.
  const sites = await loadExportableSites(supabase, context.membership);
  const siteId =
    values.site && sites.some((site) => site.id === values.site) ? values.site : null;

  return (
    <PageContent>
      <NavBar
        title={t("exports.heading")}
        subtitle={t("exports.intro")}
        back={{
          href: "/manage/meer",
          label: t("manageMore.heading"),
          phoneOnly: true,
        }}
      />
      <div className="flex flex-col gap-7 px-gutter pb-10 md:px-gutter-desktop">
        <ExportTabs current="uren" />
        <PartBoundary>
          <Suspense fallback={<ExportFormSkeleton />}>
            <ExportCreation
              supabase={supabase}
              organizationId={organizationId}
              sites={sites}
            />
          </Suspense>
        </PartBoundary>
        <PartBoundary>
          <Suspense fallback={<ExportHistorySkeleton />}>
            <ExportHistory
              supabase={supabase}
              organizationId={organizationId}
              userId={context.claims.userId}
              sites={sites}
              values={values}
              siteId={siteId}
            />
          </Suspense>
        </PartBoundary>
      </div>
    </PageContent>
  );
}

type Supabase = Awaited<ReturnType<typeof createClient>>;
type ExportSites = Awaited<ReturnType<typeof loadExportableSites>>;

/** The creation form: needs the enabled modules and, with interim on, the agencies. */
async function ExportCreation({
  supabase,
  organizationId,
  sites,
}: {
  supabase: Supabase;
  organizationId: string;
  sites: ExportSites;
}) {
  const enabledModules = await loadEnabledModules(supabase, organizationId);
  // With the interim module on: the agencies of the workers this manager sees.
  const agencies = enabledModules.some(({ module }) => module.id === "interim")
    ? await loadAgencies(supabase, organizationId)
    : [];
  return (
    <ExportForm
      sites={sites}
      agencies={agencies}
      quickPicks={periodQuickPicks(nowMs())}
      action={createExportAction}
    />
  );
}

/** The export history under its toolbar. */
async function ExportHistory({
  supabase,
  organizationId,
  userId,
  sites,
  values,
  siteId,
}: {
  supabase: Supabase;
  organizationId: string;
  userId: string;
  sites: ExportSites;
  values: ListValues;
  siteId: string | null;
}) {
  // Filters go in the query, before the limit; the id breaks ties so "meer
  // tonen" never repeats or skips a row. A period overlaps when it ends after
  // `from` and starts before `to`. An export without sites covers all of them.
  let historyQuery = supabase
    .from("exports")
    .select(
      "id, period_from, period_to, format_version, site_ids, row_count, created_by, created_at, content_sha256, signing_key_id, interim_agency",
    )
    .eq("organization_id", organizationId);
  if (values.from) historyQuery = historyQuery.gte("period_to", values.from);
  if (values.to) historyQuery = historyQuery.lte("period_from", values.to);
  if (siteId)
    historyQuery = historyQuery.or(`site_ids.is.null,site_ids.cs.{${siteId}}`);
  const { data: loadedRows, error: exportsError } = await historyQuery
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(pageLimit(values.meer, PAGE_SIZE));
  if (exportsError) throw new Error(`exports_unavailable:${exportsError.code}`);
  const shownLimit = PAGE_SIZE * Number(values.meer ?? 1);
  const hasMore = loadedRows.length > shownLimit;
  const exportRows = loadedRows.slice(0, shownLimit);
  const filtered = siteId !== null || values.from !== null || values.to !== null;
  const siteNames = new Map(sites.map((site) => [site.id, site.name]));

  // The creators' names wait for the history.
  const creatorIds = [...new Set(exportRows.map((row) => row.created_by))];
  const { data: creatorRows, error: creatorsError } =
    creatorIds.length === 0
      ? { data: [], error: null }
      : await supabase
          .from("employees")
          .select("user_id, display_name")
          .eq("organization_id", organizationId)
          .in("user_id", creatorIds);
  if (creatorsError) throw new Error(`employees_unavailable:${creatorsError.code}`);
  const creatorNames = new Map(
    creatorRows.map((row) => [row.user_id, row.display_name] as const),
  );

  function creatorLabel(creatorId: string): string {
    if (creatorId === userId) return t("exports.createdByYou");
    return creatorNames.get(creatorId) ?? t("exports.createdByOther");
  }

  function formatLabel(version: string): string {
    return t(version === EXPORT_FORMAT_V2 ? "exports.formatV2" : "exports.formatV1", {
      version,
    });
  }

  /**
   * One obvious action per export: the hours as a CSV that opens in Excel
   * (";" + BOM, lib/exports/csv.ts). The files for an inspection sit behind
   * a disclosure, each with one line on what it is for. v2 adds the
   * corrections file and the signed manifest; for v1 only the signed JSON.
   * Plain <a>, never <Link>: a prefetch would count as a download.
   */
  function downloads(row: { id: string; format_version: string }, period: string) {
    const v2 = row.format_version === EXPORT_FORMAT_V2;
    const base = `/manage/meer/exports/${row.id}`;
    const checkFiles: CheckFile[] = v2
      ? [
          {
            segment: "correcties",
            label: "exports.downloadCorrections",
            explain: "exports.correctionsExplain",
          },
          {
            segment: "json",
            label: "exports.downloadJson",
            explain: "exports.jsonExplain",
          },
          {
            segment: "controle",
            label: "exports.downloadManifest",
            explain: "exports.manifestExplain",
          },
        ]
      : [
          {
            segment: "json",
            label: "exports.downloadJson",
            explain: "exports.csvUnsigned",
          },
        ];
    return (
      <div className="flex flex-col items-start gap-1">
        <a
          href={`${base}/csv`}
          aria-label={`${t("exports.downloadCsv")}: ${period}`}
          className={buttonClassName("secondary", "sm")}
        >
          <Download aria-hidden="true" className="size-5 shrink-0" strokeWidth={2.25} />
          {t("exports.downloadCsv")}
        </a>
        <details className="group w-full">
          <summary className="focus-ring inline-flex min-h-touch-target cursor-pointer list-none items-center gap-2 rounded-control px-1 text-subhead font-semibold text-ink-2 [&::-webkit-details-marker]:hidden">
            <ChevronDown
              aria-hidden="true"
              className="size-4 shrink-0 transition-transform group-open:rotate-180"
              strokeWidth={2.5}
            />
            {t("exports.checkFiles")}
            <span className="sr-only">: {period}</span>
          </summary>
          <div className="flex max-w-md flex-col gap-3 pt-1 pb-2">
            <p className="px-1 text-subhead text-ink-2">
              {t("exports.checkFilesIntro")}
            </p>
            <ul className="flex flex-col gap-3">
              {checkFiles.map((file) => (
                <li key={file.segment} className="flex flex-col items-start gap-1">
                  <a
                    href={`${base}/${file.segment}`}
                    aria-label={`${t(file.label)}: ${period}`}
                    className={DOWNLOAD}
                  >
                    {t(file.label)}
                  </a>
                  <p className="px-1 text-subhead text-ink-2">{t(file.explain)}</p>
                </li>
              ))}
            </ul>
          </div>
        </details>
      </div>
    );
  }

  function sitesLabel(siteIds: readonly string[] | null): string {
    if (siteIds === null) return t("exports.allSites");
    return siteIds.map((id) => siteNames.get(id) ?? "—").join(", ");
  }

  // The secondary downloads: on `card`, not `paper` (paper is black in dark
  // mode, a black button on grey). Underlined so they read as links, not as
  // a second main action.
  const DOWNLOAD =
    "focus-ring inline-flex min-h-touch-target items-center rounded-control px-1 text-subhead font-bold text-ink underline underline-offset-4";

  const filters: ToolbarFilter[] = [
    ...(sites.length > 1
      ? [
          {
            kind: "select" as const,
            key: "site",
            label: t("manage.siteFilterLabel"),
            allLabel: t("manage.siteFilterAll"),
            options: sites.map((site) => ({ value: site.id, label: site.name })),
            primary: true,
          },
        ]
      : []),
    { kind: "date", key: "from", label: t("exports.filterFrom") },
    { kind: "date", key: "to", label: t("exports.filterTo") },
  ];

  return (
    <section className="flex flex-col gap-5">
      <h2 className="text-section">{t("exports.listHeading")}</h2>
      <ListNav
        basePath="/manage/meer/exports"
        spec={EXPORTS_SPEC}
        values={{ ...values, site: siteId }}
        filterKeys={["site", "from", "to"]}
      >
        {exportRows.length > 0 || filtered ? (
          <ListToolbar
            filters={filters}
            count={
              exportRows.length === 0
                ? null
                : [
                    t("list.countExports", { count: exportRows.length }),
                    hasMore ? t("list.hasMore") : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")
            }
          />
        ) : null}
        <ListResults>
          {exportRows.length === 0 ? (
            filtered ? (
              <NoResults kind="items" />
            ) : (
              <div className="rounded-card bg-card shadow-card">
                <EmptyState
                  compact
                  icon={FileDown}
                  title={t("exports.empty")}
                  body={t("exports.emptyBody")}
                />
              </div>
            )
          ) : (
            // By the list's own width: the table needs 57rem, which a 1024px window
            // with its sidebar does not leave.
            <div className="@container">
              <div className="@min-[57rem]:hidden">
                <Section footer={t("exports.indicative")}>
                  {exportRows.map((row) => {
                    const createdAt = new Date(row.created_at);
                    const period = t("exports.period", {
                      from: dateLabel(row.period_from),
                      to: dateLabel(row.period_to),
                    });
                    return (
                      <ListItem key={row.id} className="gap-3 py-3">
                        <div className="flex min-w-0 flex-col">
                          <p className="text-body break-words">{period}</p>
                          <p className="text-subhead text-ink-2">
                            {[
                              sitesLabel(row.site_ids),
                              row.interim_agency
                                ? t("exports.agencyValue", {
                                    agency: row.interim_agency,
                                  })
                                : null,
                              t("exports.rows", { count: row.row_count }),
                              `${formatBrusselsDate(createdAt)} ${formatBrusselsTime(createdAt)} ${t(
                                "exports.createdByShort",
                                { name: creatorLabel(row.created_by) },
                              )}`,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                          <p className="font-mono text-footnote text-ink-2">
                            {t("exports.hash", {
                              hash: shortHash(row.content_sha256),
                            })}
                          </p>
                          <p className="text-footnote text-ink-2">
                            {formatLabel(row.format_version)}
                          </p>
                          {row.signing_key_id === DEV_UNSIGNED_KEY_ID ? (
                            <p className="text-footnote text-ink-2">
                              {t("exports.devUnsigned")}
                            </p>
                          ) : null}
                        </div>
                        {downloads(row, period)}
                      </ListItem>
                    );
                  })}
                </Section>
              </div>

              <div className="hidden flex-col gap-2 @min-[57rem]:flex">
                <DataTable label={t("exports.listHeading")}>
                  <DataHead>
                    <Th>{t("exports.periodColumn")}</Th>
                    <Th>{t("exports.sitesColumn")}</Th>
                    <Th align="right">{t("exports.rowsColumn")}</Th>
                    <Th>{t("exports.createdColumn")}</Th>
                    <Th>{t("exports.hashColumn")}</Th>
                    <Th className="w-72">{t("exports.downloadColumn")}</Th>
                  </DataHead>
                  <tbody>
                    {exportRows.map((row) => {
                      const createdAt = new Date(row.created_at);
                      const period = t("exports.period", {
                        from: dateLabel(row.period_from),
                        to: dateLabel(row.period_to),
                      });
                      return (
                        <Tr key={row.id}>
                          <Td className="font-semibold">{period}</Td>
                          <Td>
                            {sitesLabel(row.site_ids)}
                            {row.interim_agency ? (
                              <span className="block text-footnote text-ink-2">
                                {t("exports.agencyValue", {
                                  agency: row.interim_agency,
                                })}
                              </span>
                            ) : null}
                          </Td>
                          <Td align="right" className="tabular-nums">
                            {row.row_count}
                          </Td>
                          <Td>
                            {creatorLabel(row.created_by)}
                            <span className="block text-footnote text-ink-2 tabular-nums">
                              {formatBrusselsDate(createdAt)}{" "}
                              {formatBrusselsTime(createdAt)}
                            </span>
                          </Td>
                          <Td className="font-mono text-footnote text-ink-2">
                            {shortHash(row.content_sha256)}
                            <span className="block font-sans">
                              {formatLabel(row.format_version)}
                            </span>
                            {row.signing_key_id === DEV_UNSIGNED_KEY_ID ? (
                              <span className="block font-sans">
                                {t("exports.devUnsigned")}
                              </span>
                            ) : null}
                          </Td>
                          {/* One width, open or not: the other columns never move. */}
                          <Td className="w-72">
                            <div className="w-64">{downloads(row, period)}</div>
                          </Td>
                        </Tr>
                      );
                    })}
                  </tbody>
                </DataTable>
                <p className="px-1 text-subhead text-ink-2">
                  {t("exports.indicative")}
                </p>
              </div>
            </div>
          )}
        </ListResults>
        <ListMore
          countKey="meer"
          max={MAX_PAGES}
          shown={exportRows.length}
          hasMore={hasMore}
        />
      </ListNav>
    </section>
  );
}
