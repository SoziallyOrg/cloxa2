"use client";

import { useDeferredValue, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import type { Route } from "next";
import { createPortal } from "react-dom";
import { Send, Users, X } from "lucide-react";

import { t, type CatalogKey } from "@cloxa/i18n";

import { callAction } from "@/lib/actions/call";
import type { ManageActionResult } from "@/lib/manage/errors";

import { ReloadIfUpdated } from "../ui/ActionError";
import { ActivityIndicator } from "../ui/ActivityIndicator";
import { Alert } from "../ui/Alert";
import { Button, buttonClassName } from "../ui/Button";
import { cx } from "../ui/cx";
import { Badge, DataHead, DataTable, Td, Th, Tr } from "../ui/DataTable";
import { EmptyState } from "../ui/EmptyState";
import { ListItem, Row, Section } from "../ui/List";
import {
  ListNav,
  ListResults,
  ListToolbar,
  NoResults,
  SortHeader,
  type ListNavProps,
  type ToolbarFilter,
  type ToolbarSort,
} from "../ui/ListToolbar";
import { RowOpen } from "../ui/RowOpen";
import { SidePanel } from "../ui/SidePanel";
import { TEAM_COLUMN_CLASS, TEAM_INVITED_COLUMN_CLASS } from "./team-columns";

export interface TeamListRow {
  id: string;
  name: string;
  /** Searched too, never shown in the title. */
  code: string | null;
  /** "Hoofdvestiging · Bediende". */
  subtitle: string;
  /** "Uitgenodigd", "Geschorst", a leaving date; `null` when simply active. */
  status: string | null;
  /** The viewer may not read this login's status: show none, not "Actief". */
  statusUnknown?: boolean;
  /** Detail page; invitations have none. */
  href: string | null;
  /** An open invitation that can still be revoked. */
  invitationId?: string;
  /** Owners and admins only; `null` when the viewer may not read roles. */
  role: string | null;
  /** The statute label ("Bediende", "Student"): the module badge. */
  statute: string | null;
  sites: readonly string[];
  /** "vandaag 08:02"; `null` when nothing was clocked in the last 14 days. */
  lastClock: string | null;
}

export interface TeamListProps {
  segment: "actief" | "uitgenodigd" | "uit-dienst";
  /** Already filtered and sorted by the server; only the name/code search is left to do here. */
  rows: readonly TeamListRow[];
  /** The segment has nobody at all (before any filter): the plain empty state. */
  segmentIsEmpty: boolean;
  nav: Omit<ListNavProps, "children" | "keep">;
  filters: readonly ToolbarFilter[];
  sort: ToolbarSort;
  /** Shown when the segment has nobody at all (not when a search finds nobody). */
  empty: { title: string; body: string };
  /** Show the Rol column: only when the viewer may read roles. */
  showRoles: boolean;
  revokeAction?: (formData: FormData) => Promise<ManageActionResult>;
  resendAction?: (formData: FormData) => Promise<ManageActionResult>;
}

/** The search is local on purpose: names and codes never go in the URL. */
function matches(row: TeamListRow, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase("nl-BE");
  if (needle === "") return true;
  return [row.name, row.code ?? "", row.subtitle].some((field) =>
    field.toLocaleLowerCase("nl-BE").includes(needle),
  );
}

/** `end` in the table; `start` under the text of a phone row and in the panel. */
type ActionAlign = "start" | "end";

type Result = { tone: "done" | "wait" | "error"; key: CatalogKey };

/**
 * What can be done with one open invitation: send it again, or take it back. Two
 * buttons that look like it, side by side, and one line under them that says what came
 * of it. "Wacht even" is no failure, so it is not red. Taking back asks first: the
 * person can no longer get in with that mail.
 */
function InvitationActions({
  invitationId,
  name,
  revokeAction,
  resendAction,
  align = "end",
}: {
  invitationId: string;
  name: string;
  revokeAction: (formData: FormData) => Promise<ManageActionResult>;
  resendAction: ((formData: FormData) => Promise<ManageActionResult>) | undefined;
  align?: ActionAlign;
}) {
  const [busy, setBusy] = useState<"resend" | "revoke" | null>(null);
  const [, startTransition] = useTransition();
  const [result, setResult] = useState<Result | null>(null);
  const [asking, setAsking] = useState(false);

  function run(
    kind: "resend" | "revoke",
    action: (formData: FormData) => Promise<ManageActionResult>,
  ) {
    setResult(null);
    setBusy(kind);
    startTransition(async () => {
      const formData = new FormData();
      formData.set("id", invitationId);
      const call = await callAction(
        () => action(formData),
        kind === "resend" ? "manageTeam.errorGeneric" : "manageTeam.revokeError",
      );
      const outcome = call.ok ? call.value : call;
      setBusy(null);
      if (!outcome.ok) {
        setResult({
          tone: outcome.errorKey === "manageTeam.errorResendTooSoon" ? "wait" : "error",
          key: outcome.errorKey,
        });
      } else if (kind === "resend") {
        setResult({ tone: "done", key: "manageTeam.resent" });
      }
    });
  }

  return (
    <div
      className={cx(
        "flex max-w-full flex-col gap-2",
        align === "start" ? "items-start text-left" : "items-end text-right",
      )}
    >
      <div className={cx("flex flex-wrap gap-2", align === "end" && "justify-end")}>
        {resendAction ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={busy === "resend"}
            disabled={busy !== null}
            onClick={() => run("resend", resendAction)}
          >
            <span className="inline-flex items-center gap-2 whitespace-nowrap">
              {busy === "resend" ? null : (
                <Send aria-hidden="true" className="size-4 shrink-0" strokeWidth={2} />
              )}
              {t("manageTeam.resend")}
            </span>
          </Button>
        ) : null}
        <button
          type="button"
          aria-haspopup="dialog"
          disabled={busy !== null}
          aria-busy={busy === "revoke" || undefined}
          onClick={() => setAsking(true)}
          className="focus-ring inline-flex min-h-touch-target items-center gap-2 rounded-control bg-danger-tint px-3 text-callout font-bold whitespace-nowrap text-danger-tint-ink pressable not-disabled:hover:bg-danger-tint/70 disabled:opacity-60"
        >
          {busy === "revoke" ? (
            <ActivityIndicator size="sm" />
          ) : (
            <X aria-hidden="true" className="size-4 shrink-0" strokeWidth={2.5} />
          )}
          {t("manageTeam.revoke")}
        </button>
      </div>
      {result ? (
        <p
          role={result.tone === "error" ? "alert" : "status"}
          className={cx(
            "max-w-64 text-subhead",
            result.tone === "error" ? "text-danger" : "text-ink-2",
          )}
        >
          {t(result.key)}
        </p>
      ) : null}
      <ReloadIfUpdated errorKey={result?.tone === "error" ? result.key : null} />
      {/* At the end of the page: the list for phones and the table both hold this row, and
          an open dialog in the hidden one would leave a page that reacts to nothing. */}
      {asking
        ? createPortal(
            <Alert
              open
              onClose={() => setAsking(false)}
              title={t("manageTeam.revokeTitle")}
              message={t("manageTeam.revokeBody", { name })}
              confirmLabel={t("manageTeam.revoke")}
              destructive
              onConfirm={() => run("revoke", revokeAction)}
            />,
            document.body,
          )
        : null}
    </div>
  );
}

function statusBadge(row: TeamListRow): ReactNode {
  if (row.statusUnknown) return t("common.none");
  return row.status ? (
    <Badge tone="break">{row.status}</Badge>
  ) : (
    <Badge tone="forest">{t("manageTeam.statusActive")}</Badge>
  );
}

/**
 * The team under the shared list toolbar (search, site, "Filters", sort). From
 * 1024px a real table (name, role, statute, site, status, last clock) with
 * sortable headings; choosing a row shows a summary in the side panel with a
 * link to the full page. Below that, the soft list of rows. Both are in the
 * markup and CSS picks one.
 */
export function TeamList(props: TeamListProps) {
  return (
    <ListNav {...props.nav}>
      <TeamListInner {...props} />
    </ListNav>
  );
}

function TeamListInner({
  segment,
  rows,
  segmentIsEmpty,
  filters,
  sort,
  empty,
  showRoles,
  revokeAction,
  resendAction,
}: TeamListProps) {
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const deferred = useDeferredValue(query);
  const visible = rows.filter((row) => matches(row, deferred));
  // The selection follows what is on screen: a filter that removes the person
  // also clears it, so the panel never shows someone the list does not.
  const selected = visible.find((row) => row.id === selectedId) ?? null;
  if (selectedId !== null && selected === null) setSelectedId(null);
  // An invitation has no registrations yet: no such column, and its room goes to
  // the address it was sent to.
  const invited = segment === "uitgenodigd";
  const columns = invited ? TEAM_INVITED_COLUMN_CLASS : TEAM_COLUMN_CLASS;
  const lastClockOf = (row: TeamListRow) =>
    row.lastClock ?? t("manageTeam.lastClockNone");

  if (segmentIsEmpty) {
    return (
      <div className="rounded-card bg-card shadow-card">
        <EmptyState icon={Users} title={empty.title} body={empty.body} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <ListToolbar
        search={{
          label: t("manageTeam.searchLabel"),
          placeholder: t("manageTeam.searchPlaceholder"),
          value: query,
          onChange: setQuery,
        }}
        filters={filters}
        sort={sort}
        count={t("list.countPeople", { count: visible.length })}
      />

      <ListResults>
        {visible.length === 0 ? (
          <NoResults search={deferred} onClear={() => setQuery("")} />
        ) : (
          <>
            <div className="lg:hidden">
              <Section>
                {visible.map((row) =>
                  row.href ? (
                    <Row
                      key={row.id}
                      href={row.href}
                      title={row.name}
                      subtitle={row.subtitle}
                      value={row.status ?? undefined}
                    />
                  ) : (
                    // Not a `Row`: two buttons beside the name leave it no room.
                    <ListItem key={row.id}>
                      <span className="text-body break-words">{row.name}</span>
                      <span className="text-subhead break-words text-ink-2">
                        {row.subtitle}
                      </span>
                      {row.invitationId && revokeAction ? (
                        <InvitationActions
                          invitationId={row.invitationId}
                          name={row.name}
                          revokeAction={revokeAction}
                          resendAction={resendAction}
                          align="start"
                        />
                      ) : null}
                    </ListItem>
                  ),
                )}
              </Section>
            </div>

            <div className="@container hidden lg:block">
              <DataTable label={t("manageTeam.heading")} fixed>
                <DataHead>
                  <SortHeader
                    column="naam"
                    label={t("manageTeam.nameLabel")}
                    className={columns.name}
                  />
                  {showRoles ? (
                    <Th className={columns.role}>{t("manageTeam.roleLabel")}</Th>
                  ) : null}
                  <Th className={columns.statute}>{t("manageTeam.statuteLabel")}</Th>
                  <Th className={columns.site}>{t("manageTeam.siteColumn")}</Th>
                  {segment === "uit-dienst" ? (
                    <SortHeader
                      column="vertrek"
                      label={t("manageTeam.sortLeft")}
                      defaultDir="desc"
                      className={columns.status}
                    />
                  ) : (
                    <Th className={columns.status}>{t("manageTeam.statusColumn")}</Th>
                  )}
                  {segment === "actief" ? (
                    <SortHeader
                      column="klok"
                      label={t("manageTeam.lastClockColumn")}
                      defaultDir="desc"
                      className={TEAM_COLUMN_CLASS.lastClock}
                    />
                  ) : invited ? null : (
                    <Th className={TEAM_COLUMN_CLASS.lastClock}>
                      {t("manageTeam.lastClockColumn")}
                    </Th>
                  )}
                  <Th className={columns.actions}>
                    <span className="sr-only">{t("manageTeam.summaryColumn")}</span>
                  </Th>
                </DataHead>
                <tbody>
                  {visible.map((row) => {
                    const isSelected = row.id === selected?.id;
                    return (
                      <Tr
                        key={row.id}
                        selected={isSelected}
                        onSelect={() => setSelectedId(isSelected ? null : row.id)}
                      >
                        <Td>
                          {row.href ? (
                            <Link
                              href={row.href as Route}
                              onClick={(event) => event.stopPropagation()}
                              title={row.name}
                              className="focus-ring inline-flex min-h-touch-target max-w-full items-center rounded-control font-bold underline-offset-4 hover:underline"
                            >
                              <span className="line-clamp-2 min-w-0 break-words">
                                {row.name}
                              </span>
                            </Link>
                          ) : (
                            <>
                              <span
                                title={row.name}
                                className="line-clamp-2 font-bold break-words"
                              >
                                {row.name}
                              </span>
                              <span className="block text-footnote break-words text-ink-2">
                                {row.subtitle}
                              </span>
                            </>
                          )}
                        </Td>
                        {showRoles ? (
                          <Td
                            className={cx("truncate", columns.role)}
                            title={row.role ?? undefined}
                          >
                            {row.role ?? t("common.none")}
                          </Td>
                        ) : null}
                        <Td className={columns.statute}>
                          {row.statute ? (
                            <Badge>{row.statute}</Badge>
                          ) : (
                            t("common.none")
                          )}
                        </Td>
                        <Td
                          title={
                            row.sites.length > 0 ? row.sites.join(", ") : undefined
                          }
                          className={columns.site}
                        >
                          <span className="line-clamp-2 break-words">
                            {row.sites.length > 0
                              ? row.sites.join(", ")
                              : t("common.none")}
                          </span>
                        </Td>
                        <Td className={columns.status}>
                          {/* A leaving date is plain text: it may wrap, a chip may not. */}
                          {segment === "uit-dienst" ? row.status : statusBadge(row)}
                        </Td>
                        {invited ? null : (
                          <Td
                            className={cx(
                              "text-ink-2 tabular-nums",
                              TEAM_COLUMN_CLASS.lastClock,
                            )}
                          >
                            {lastClockOf(row)}
                          </Td>
                        )}
                        <Td align="right">
                          {row.invitationId && revokeAction ? (
                            <InvitationActions
                              invitationId={row.invitationId}
                              name={row.name}
                              revokeAction={revokeAction}
                              resendAction={resendAction}
                            />
                          ) : row.href ? (
                            <RowOpen
                              label={t("manageTeam.showSummary", { name: row.name })}
                              open={isSelected}
                              onToggle={() => setSelectedId(isSelected ? null : row.id)}
                            />
                          ) : null}
                        </Td>
                      </Tr>
                    );
                  })}
                </tbody>
              </DataTable>
            </div>
          </>
        )}
      </ListResults>

      <SidePanel
        title={selected?.name ?? t("manageToday.panelTitle")}
        open={selected !== null}
        onClose={() => setSelectedId(null)}
      >
        {selected ? (
          <div className="flex flex-col gap-5">
            {invited ? (
              <p className="text-body break-words text-ink-2">{selected.subtitle}</p>
            ) : null}
            <dl className="flex flex-col gap-3 text-callout">
              {invited ? null : (
                <Fact label={t("manageTeam.codeColumn")} value={selected.code} />
              )}
              {showRoles ? (
                <Fact label={t("manageTeam.roleLabel")} value={selected.role} />
              ) : null}
              <Fact label={t("manageTeam.statuteLabel")} value={selected.statute} />
              <Fact
                label={t("manageTeam.siteColumn")}
                value={selected.sites.length > 0 ? selected.sites.join(", ") : null}
              />
              <Fact
                label={t("manageTeam.statusColumn")}
                value={
                  selected.statusUnknown
                    ? null
                    : (selected.status ?? t("manageTeam.statusActive"))
                }
              />
              {invited ? null : (
                <Fact
                  label={t("manageTeam.lastClockColumn")}
                  value={lastClockOf(selected)}
                />
              )}
            </dl>
            {selected.href ? (
              <Link
                href={selected.href as Route}
                className={buttonClassName("primary", "md", true)}
              >
                {t("manageTeam.openDetail")}
              </Link>
            ) : selected.invitationId && revokeAction ? (
              <InvitationActions
                // Each invitation its own: "opnieuw verstuurd" never shows at the next one.
                key={selected.invitationId}
                invitationId={selected.invitationId}
                name={selected.name}
                align="start"
                revokeAction={revokeAction}
                resendAction={resendAction}
              />
            ) : null}
          </div>
        ) : null}
      </SidePanel>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="flex justify-between gap-4 border-b border-line pb-2.5 last:border-b-0">
      <dt className="shrink-0 text-ink-2">{label}</dt>
      <dd className="text-right font-semibold break-words">
        {value ?? t("common.none")}
      </dd>
    </div>
  );
}
