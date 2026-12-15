import {
  formatBrusselsDate,
  formatBrusselsTime,
  t,
  type CatalogKey,
} from "@cloxa/i18n";
import { interimAgency } from "@cloxa/modules";

import { ChevronDown, Download, FileDown } from "lucide-react";

import { ExportForm } from "@/components/exports/ExportForm";
import { buttonClassName } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { DataHead, DataTable, Td, Th, Tr } from "@/components/ui/DataTable";
import { ListItem, Section } from "@/components/ui/List";
import { NavBar } from "@/components/ui/NavBar";
import { PageTransition } from "@/components/ui/PageTransition";
import { requireManager } from "@/lib/auth/context";
import { previewHold } from "@/lib/preview";
import { nowMs } from "@/lib/clock/now";
import { periodQuickPicks } from "@/lib/exports/brussels";
import { loadExportableSites } from "@/lib/exports/load";
import { loadEnabledModules } from "@/lib/modules/load";
import { EXPORT_FORMAT_V2 } from "@/lib/exports/content";
import { DEV_UNSIGNED_KEY_ID } from "@/lib/exports/signing";
import { createClient } from "@/lib/supabase/server";

import { createExportAction } from "./actions";

const LIST_LIMIT = 50;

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

export default async function ManageExportsPage() {
  const context = await requireManager();
  await previewHold();
  const supabase = await createClient();

  // Exportable sites, the export history and the enabled modules need nothing
  // from each other. Never select content here: it is only served through the
  // audited download.
  const [sites, { data: exportRows, error: exportsError }, enabledModules] =
    await Promise.all([
      loadExportableSites(supabase, context.membership),
      supabase
        .from("exports")
        .select(
          "id, period_from, period_to, format_version, site_ids, row_count, created_by, created_at, content_sha256, signing_key_id, interim_agency",
        )
        .eq("organization_id", context.membership.organizationId)
        .order("created_at", { ascending: false })
        .limit(LIST_LIMIT),
      loadEnabledModules(supabase, context.membership.organizationId),
    ]);
  if (exportsError) throw new Error(`exports_unavailable:${exportsError.code}`);
  const siteNames = new Map(sites.map((site) => [site.id, site.name]));

  // With the interim module on: the agencies of the workers this manager sees.
  // The creators' names wait for the history; the agencies for the modules.
  const interimOn = enabledModules.some(({ module }) => module.id === "interim");
  const creatorIds = [...new Set(exportRows.map((row) => row.created_by))];
  const [agencies, { data: creatorRows, error: creatorsError }] = await Promise.all([
    interimOn
      ? loadAgencies(supabase, context.membership.organizationId)
      : Promise.resolve<string[]>([]),
    creatorIds.length === 0
      ? Promise.resolve({ data: [], error: null })
      : supabase
          .from("employees")
          .select("user_id, display_name")
          .eq("organization_id", context.membership.organizationId)
          .in("user_id", creatorIds),
  ]);
  if (creatorsError) throw new Error(`employees_unavailable:${creatorsError.code}`);
  const creatorNames = new Map(
    creatorRows.map((row) => [row.user_id, row.display_name] as const),
  );

  function creatorLabel(userId: string): string {
    if (userId === context.claims.userId) return t("exports.createdByYou");
    return creatorNames.get(userId) ?? t("exports.createdByOther");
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

  return (
    <PageTransition>
      <NavBar title={t("exports.heading")} subtitle={t("exports.intro")} />
      <div className="flex flex-col gap-7 px-gutter pb-10 md:px-gutter-desktop">
        <ExportForm
          sites={sites}
          agencies={agencies}
          quickPicks={periodQuickPicks(nowMs())}
          action={createExportAction}
        />

        {exportRows.length === 0 ? (
          <div className="rounded-card bg-card shadow-card">
            <EmptyState
              icon={FileDown}
              title={t("exports.empty")}
              body={t("exports.emptyBody")}
            />
          </div>
        ) : (
          <>
            <div className="lg:hidden">
              <Section
                header={t("exports.listHeading")}
                footer={t("exports.indicative")}
              >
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
                              ? t("exports.agencyValue", { agency: row.interim_agency })
                              : null,
                            t("exports.rows", { count: row.row_count }),
                            t("exports.createdBy", {
                              name: creatorLabel(row.created_by),
                              date: `${formatBrusselsDate(createdAt)} ${formatBrusselsTime(createdAt)}`,
                            }),
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                        <p className="font-mono text-footnote text-ink-2">
                          {t("exports.hash", { hash: shortHash(row.content_sha256) })}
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

            <section className="hidden flex-col gap-2 lg:flex">
              <h2 className="px-1 text-footnote font-bold text-ink-2">
                {t("exports.listHeading")}
              </h2>
              <DataTable label={t("exports.listHeading")}>
                <DataHead>
                  <Th>{t("exports.periodColumn")}</Th>
                  <Th>{t("exports.sitesColumn")}</Th>
                  <Th align="right">{t("exports.rowsColumn")}</Th>
                  <Th>{t("exports.createdColumn")}</Th>
                  <Th>{t("exports.hashColumn")}</Th>
                  <Th>{t("exports.downloadColumn")}</Th>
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
                              {t("exports.agencyValue", { agency: row.interim_agency })}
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
                        <Td className="min-w-64">{downloads(row, period)}</Td>
                      </Tr>
                    );
                  })}
                </tbody>
              </DataTable>
              <p className="px-1 text-subhead text-ink-2">{t("exports.indicative")}</p>
            </section>
          </>
        )}
      </div>
    </PageTransition>
  );
}
