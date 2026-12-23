"use client";

import { useDeferredValue, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import type { Route } from "next";
import { Users } from "lucide-react";

import { t, type CatalogKey } from "@cloxa/i18n";

import { callAction } from "@/lib/actions/call";
import type { ManageActionResult } from "@/lib/manage/errors";

import { ReloadIfUpdated } from "../ui/ActionError";
import { ActivityIndicator } from "../ui/ActivityIndicator";
import { buttonClassName } from "../ui/Button";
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

/** `end` in the table and the panel; `start` under the text of a phone row. */
type ActionAlign = "start" | "end";

const BUTTON_EDGE = { start: "-ml-2", end: "-mr-2" } as const;
const COLUMN_ALIGN = {
  start: "items-start text-left",
  end: "items-end text-right",
} as const;

/** Revokes one invitation; a failure is said out loud instead of the row silently staying. */
function RevokeForm({
  invitationId,
  action,
  align,
}: {
  invitationId: string;
  action: (formData: FormData) => Promise<ManageActionResult>;
  align: ActionAlign;
}) {
  const [pending, startTransition] = useTransition();
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);

  function revoke() {
    setErrorKey(null);
    startTransition(async () => {
      const formData = new FormData();
      formData.set("id", invitationId);
      const call = await callAction(() => action(formData), "manageTeam.revokeError");
      const result = call.ok ? call.value : call;
      if (!result.ok) setErrorKey(result.errorKey);
    });
  }

  return (
    <div className={cx("flex max-w-full flex-col gap-1", COLUMN_ALIGN[align])}>
      <button
        type="button"
        disabled={pending}
        aria-busy={pending || undefined}
        onClick={revoke}
        className={cx(
          "focus-ring inline-flex min-h-touch-target shrink-0 items-center gap-2 rounded-control px-2 text-body text-danger pressable disabled:opacity-60",
          BUTTON_EDGE[align],
        )}
      >
        {pending ? <ActivityIndicator size="sm" /> : null}
        {t("manageTeam.revoke")}
      </button>
      {errorKey ? (
        <p role="alert" className="text-subhead text-danger">
          {t(errorKey)}
        </p>
      ) : null}
      <ReloadIfUpdated errorKey={errorKey} />
    </div>
  );
}

/** Sends the invitation mail again; the answer (sent, or why not) stays visible under the button. */
function ResendForm({
  invitationId,
  action,
  align,
}: {
  invitationId: string;
  action: (formData: FormData) => Promise<ManageActionResult>;
  align: ActionAlign;
}) {
  const [pending, startTransition] = useTransition();
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);
  const [sent, setSent] = useState(false);

  function resend() {
    setErrorKey(null);
    setSent(false);
    startTransition(async () => {
      const formData = new FormData();
      formData.set("id", invitationId);
      const call = await callAction(() => action(formData), "manageTeam.errorGeneric");
      const result = call.ok ? call.value : call;
      if (result.ok) setSent(true);
      else setErrorKey(result.errorKey);
    });
  }

  return (
    <div className={cx("flex max-w-full flex-col gap-1", COLUMN_ALIGN[align])}>
      <button
        type="button"
        disabled={pending}
        aria-busy={pending || undefined}
        onClick={resend}
        className={cx(
          "focus-ring inline-flex min-h-touch-target shrink-0 items-center gap-2 rounded-control px-2 text-body font-semibold text-forest pressable disabled:opacity-60",
          BUTTON_EDGE[align],
        )}
      >
        {pending ? <ActivityIndicator size="sm" /> : null}
        {t("manageTeam.resend")}
      </button>
      {sent ? (
        <p role="status" className="text-subhead text-ink-2">
          {t("manageTeam.resent")}
        </p>
      ) : null}
      {errorKey ? (
        <p role="alert" className="text-subhead text-danger">
          {t(errorKey)}
        </p>
      ) : null}
      <ReloadIfUpdated errorKey={errorKey} />
    </div>
  );
}

/** What can be done with one open invitation: send it again, or take it back. */
function InvitationActions({
  invitationId,
  revokeAction,
  resendAction,
  align = "end",
}: {
  invitationId: string;
  revokeAction: (formData: FormData) => Promise<ManageActionResult>;
  resendAction: ((formData: FormData) => Promise<ManageActionResult>) | undefined;
  align?: ActionAlign;
}) {
  return (
    <div
      className={
        align === "start"
          ? "flex flex-wrap items-start gap-x-6 gap-y-1"
          : "flex flex-col items-end gap-1"
      }
    >
      {resendAction ? (
        <ResendForm invitationId={invitationId} action={resendAction} align={align} />
      ) : null}
      <RevokeForm invitationId={invitationId} action={revokeAction} align={align} />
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
                    // Not a `Row`: two text buttons beside the name leave it no room.
                    <ListItem key={row.id}>
                      <span className="text-body break-words">{row.name}</span>
                      <span className="text-subhead break-words text-ink-2">
                        {row.subtitle}
                      </span>
                      {row.invitationId && revokeAction ? (
                        <InvitationActions
                          invitationId={row.invitationId}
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
