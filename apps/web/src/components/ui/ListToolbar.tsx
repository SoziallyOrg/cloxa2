"use client";

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useOptimistic,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Search, SlidersHorizontal, X } from "lucide-react";

import { formatBrusselsDate, t } from "@cloxa/i18n";

import {
  activeCount,
  listHref,
  nextCount,
  patchValues,
  type ListSpec,
  type ListValues,
} from "@/lib/list/filter-state";

import { ActivityIndicator } from "./ActivityIndicator";
import { busyClass } from "./busy";
import { Button } from "./Button";
import { cx } from "./cx";
import { Th } from "./DataTable";
import { EmptyState } from "./EmptyState";
import { FIELD, TOOLBAR_SELECT_WIDTH } from "./field-styles";
import { Select } from "./Select";

/**
 * The one toolbar for lists (docs/design.md, "Lists"): search, the main
 * filter, extra criteria under a "Filters" button, removable chips, a result
 * count and a sort. State lives in the URL as structured values only (see
 * `lib/list/filter-state.ts`); search text stays in the caller's own state.
 *
 * `ListNav` holds the URL state and a transition: a choice shows at once in
 * the controls, and the current results stay on screen, dimmed, until the
 * server has answered.
 */

interface ListNavValue {
  /** What is chosen, including a choice the server is still working on. */
  values: ListValues;
  pending: boolean;
  /** Applies the patch to the URL; filter changes reset "meer tonen". */
  navigate: (patch: Readonly<Record<string, string | null>>) => void;
  /** Removes every filter (not the segment or the sort). */
  clear: () => void;
  /** The number of filters that have a value. */
  active: number;
}

const ListNavContext = createContext<ListNavValue | null>(null);

export function useListNav(): ListNavValue {
  const value = useContext(ListNavContext);
  if (!value) throw new Error("list_nav_missing");
  return value;
}

export interface ListNavProps {
  basePath: string;
  spec: ListSpec;
  /** The parsed URL values (server side), including the keys that are not filters. */
  values: ListValues;
  /** The spec keys that count as filters: chips, "Wis filters". */
  filterKeys: readonly string[];
  /** Validated query values to carry along (e.g. the ISO week). */
  keep?: Readonly<Record<string, string>>;
  children: ReactNode;
}

export function ListNav({
  basePath,
  spec,
  values,
  filterKeys,
  keep = {},
  children,
}: ListNavProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  // The controls follow the person, not the server: a select that jumps back
  // to its old value until the answer arrives looks like a refused choice. The
  // next choice builds on this one too, so two quick filters both count.
  const [shown, show] = useOptimistic(values);

  const navigate = (patch: Readonly<Record<string, string | null>>) => {
    const next = patchValues(spec, shown, patch);
    startTransition(() => {
      show(next);
      router.replace(listHref(basePath, spec, next, {}, keep) as Route, {
        scroll: false,
      });
    });
  };
  const clear = () =>
    navigate(Object.fromEntries(filterKeys.map((key) => [key, null] as const)));

  return (
    <ListNavContext.Provider
      value={{
        values: shown,
        pending,
        navigate,
        clear,
        active: activeCount(spec, shown, filterKeys),
      }}
    >
      {children}
    </ListNavContext.Provider>
  );
}

/** Wraps the results: they stay visible (dimmed) while the server updates. */
export function ListResults({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const { pending } = useListNav();
  return (
    <div aria-busy={pending} className={cx(busyClass(pending), className)}>
      {children}
    </div>
  );
}

export interface ToolbarSelect {
  kind: "select";
  /** The spec key. */
  key: string;
  label: string;
  /** The "no filter" option: "Alle locaties". */
  allLabel: string;
  options: readonly { readonly value: string; readonly label: string }[];
  /** Shown in the first row next to the search; the rest sits under "Filters". */
  primary?: boolean;
}

export interface ToolbarDate {
  kind: "date";
  key: string;
  label: string;
}

export type ToolbarFilter = ToolbarSelect | ToolbarDate;

export interface ToolbarSearch {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
}

export interface ToolbarSort {
  /** `naam:asc`: the spec's `sort` and `dir` values. */
  options: readonly { readonly value: string; readonly label: string }[];
  /** True when a table with sortable headers takes over from 1024px. */
  mobileOnly?: boolean;
}

export interface ListToolbarProps {
  search?: ToolbarSearch;
  filters?: readonly ToolbarFilter[];
  sort?: ToolbarSort;
  /** "24 medewerkers": announced politely when it changes. */
  count: string | null;
  /** One short line of scope, e.g. "Medewerkers van deze locatie". */
  note?: string;
}

function dateText(day: string): string {
  // Noon UTC is the same calendar day in Brussels all year round.
  return formatBrusselsDate(new Date(`${day}T12:00:00Z`));
}

function SelectField({
  filter,
  hideLabel,
}: {
  filter: ToolbarSelect;
  hideLabel: boolean;
}) {
  const { values, navigate } = useListNav();
  const id = useId();
  return (
    <div
      className={cx(
        "flex flex-col gap-1",
        // Phones: the primary select takes the row beside "Filters".
        hideLabel && TOOLBAR_SELECT_WIDTH,
      )}
    >
      <label
        htmlFor={id}
        className={hideLabel ? "sr-only" : "text-subhead font-semibold text-ink-2"}
      >
        {filter.label}
      </label>
      <Select
        variant="toolbar"
        id={id}
        value={values[filter.key] ?? ""}
        onChange={(event) => navigate({ [filter.key]: event.target.value || null })}
      >
        <option value="">{filter.allLabel}</option>
        {filter.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </div>
  );
}

/**
 * A date field that applies when the date is complete: typing a year digit by
 * digit must not fire a request for the year 2.
 */
function DateField({ filter }: { filter: ToolbarDate }) {
  const { values, navigate } = useListNav();
  const id = useId();
  const current = values[filter.key] ?? "";
  const [draft, setDraft] = useState(current);
  const [seen, setSeen] = useState(current);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // The URL is the truth: follow it when it changes (a chip was removed).
  // Adjusting state during render avoids an extra effect pass.
  if (seen !== current) {
    setSeen(current);
    setDraft(current);
  }
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  function commit(value: string) {
    if (timer.current) clearTimeout(timer.current);
    if (value === current) return;
    if (value === "" || Number(value.slice(0, 4)) >= 2000) {
      navigate({ [filter.key]: value || null });
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-subhead font-semibold text-ink-2">
        {filter.label}
      </label>
      <input
        id={id}
        type="date"
        value={draft}
        onChange={(event) => {
          const value = event.target.value;
          setDraft(value);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => commit(value), 600);
        }}
        onBlur={(event) => commit(event.target.value)}
        className={cx(FIELD, "px-3")}
      />
    </div>
  );
}

function SortSelect({ sort }: { sort: ToolbarSort }) {
  const { values, navigate } = useListNav();
  const id = useId();
  const current = `${values.sort ?? ""}:${values.dir ?? ""}`;
  return (
    <div className={cx("w-full md:w-80", sort.mobileOnly && "lg:hidden")}>
      <label htmlFor={id} className="sr-only">
        {t("list.sortLabel")}
      </label>
      <Select
        variant="toolbar"
        id={id}
        value={current}
        onChange={(event) => {
          const [key, dir] = event.target.value.split(":");
          navigate({ sort: key ?? null, dir: dir ?? null });
        }}
      >
        {sort.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </div>
  );
}

export function ListToolbar({
  search,
  filters = [],
  sort,
  count,
  note,
}: ListToolbarProps) {
  const { values, active, navigate, clear, pending } = useListNav();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const primary = filters.filter(
    (filter): filter is ToolbarSelect => filter.kind === "select" && !!filter.primary,
  );
  const secondary = filters.filter(
    (filter) => !(filter.kind === "select" && filter.primary),
  );
  const secondaryActive = secondary.filter(
    (filter) => (values[filter.key] ?? null) !== null,
  ).length;

  const chips: { id: string; text: string; remove: () => void }[] = [];
  for (const filter of filters) {
    const value = values[filter.key] ?? null;
    if (value === null) continue;
    const shown =
      filter.kind === "date"
        ? dateText(value)
        : (filter.options.find((option) => option.value === value)?.label ?? value);
    chips.push({
      id: filter.key,
      text: t("list.chipValue", { label: filter.label, value: shown }),
      remove: () => navigate({ [filter.key]: null }),
    });
  }
  const searchText = search?.value.trim() ?? "";
  if (search && searchText !== "") {
    chips.push({
      id: "search",
      text: t("list.chipSearch", { value: searchText }),
      remove: () => search.onChange(""),
    });
  }

  return (
    <div className="flex flex-col gap-3">
      {search || primary.length > 0 || secondary.length > 0 ? (
        <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-end">
          {search ? (
            <label className="relative block w-full md:w-auto md:max-w-md md:min-w-56 md:flex-1">
              <span className="sr-only">{search.label}</span>
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-ink-2"
                strokeWidth={1.75}
              />
              <input
                type="search"
                value={search.value}
                onChange={(event) => search.onChange(event.target.value)}
                placeholder={search.placeholder}
                autoComplete="off"
                enterKeyHint="search"
                className={cx(FIELD, "w-full pr-4 pl-11 placeholder:text-ink-2")}
              />
            </label>
          ) : null}
          {/* Phones: select and "Filters" share one row, two selects each take their
              own (their texts are long); from md all sit in the main row. */}
          <div
            className={cx(
              "flex gap-3 md:contents",
              primary.length > 1 ? "flex-col sm:flex-row sm:items-end" : "items-end",
            )}
          >
            {primary.map((filter) => (
              <SelectField key={filter.key} filter={filter} hideLabel />
            ))}
            {secondary.length > 0 ? (
              <button
                type="button"
                aria-expanded={open}
                aria-controls={panelId}
                aria-label={
                  secondaryActive > 0
                    ? t("list.filtersButtonActive", { count: secondaryActive })
                    : undefined
                }
                onClick={() => setOpen((value) => !value)}
                className={cx(
                  FIELD,
                  "focus-ring inline-flex shrink-0 items-center gap-2 px-4 font-semibold pressable hover:bg-fill",
                  open && "bg-fill",
                )}
              >
                <SlidersHorizontal
                  aria-hidden="true"
                  className="size-5"
                  strokeWidth={1.75}
                />
                {t("list.filtersButton")}
                {secondaryActive > 0 ? (
                  <span
                    aria-hidden="true"
                    className="inline-flex min-w-6 items-center justify-center rounded-full bg-forest px-1.5 text-footnote font-bold text-white"
                  >
                    {secondaryActive}
                  </span>
                ) : null}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {secondary.length > 0 ? (
        <div
          id={panelId}
          role="group"
          aria-label={t("list.morePanelLabel")}
          // `hidden` would lose against `grid`: the class does the hiding.
          className={cx(
            open ? "grid" : "hidden",
            "gap-3 rounded-card bg-card p-4 shadow-card sm:grid-cols-2 lg:grid-cols-3",
          )}
        >
          {secondary.map((filter) =>
            filter.kind === "date" ? (
              <DateField key={filter.key} filter={filter} />
            ) : (
              <SelectField key={filter.key} filter={filter} hideLabel={false} />
            ),
          )}
        </div>
      ) : null}

      {chips.length > 0 ? (
        <ul
          aria-label={t("list.chipsLabel")}
          className="flex flex-wrap items-center gap-2"
        >
          {chips.map((chip) => (
            <li key={chip.id}>
              <button
                type="button"
                onClick={chip.remove}
                aria-label={t("list.chipRemove", { label: chip.text })}
                className="focus-ring inline-flex min-h-touch-target items-center gap-2 rounded-control bg-fill pr-2 pl-3.5 text-left text-subhead font-semibold text-ink pressable hover:bg-line"
              >
                {chip.text}
                <X aria-hidden="true" className="size-4" strokeWidth={2.25} />
              </button>
            </li>
          ))}
          <li>
            <button
              type="button"
              onClick={() => {
                search?.onChange("");
                if (active > 0) clear();
              }}
              className="focus-ring inline-flex min-h-touch-target items-center rounded-control px-3 text-subhead font-semibold text-forest underline underline-offset-4 pressable hover:bg-fill"
            >
              {t("list.clear")}
            </button>
          </li>
        </ul>
      ) : null}

      {count !== null || sort ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p
            role="status"
            aria-live="polite"
            className="flex items-center gap-2 text-callout font-semibold"
          >
            {count}
            {/* Like the dimming: only after a moment, so a quick answer never flickers. */}
            {pending ? (
              <ActivityIndicator
                size="sm"
                label={t("list.busy")}
                className="motion-safe:animate-fade-in-late"
              />
            ) : null}
          </p>
          {sort ? <SortSelect sort={sort} /> : null}
        </div>
      ) : null}
      {note ? <p className="text-subhead text-ink-2">{note}</p> : null}
    </div>
  );
}

/**
 * A column heading you can sort by: a real button with `aria-sort` on the
 * header cell. A second press turns the direction.
 */
export function SortHeader({
  column,
  label,
  defaultDir = "asc",
  align = "left",
  className,
}: {
  column: string;
  label: string;
  defaultDir?: "asc" | "desc";
  align?: "left" | "right";
  className?: string;
}) {
  const { values, navigate } = useListNav();
  const active = values.sort === column;
  const dir = values.dir === "desc" ? "desc" : "asc";
  const Arrow = dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <Th
      align={align}
      className={className}
      sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"}
    >
      <button
        type="button"
        onClick={() =>
          navigate({
            sort: column,
            dir: active ? (dir === "asc" ? "desc" : "asc") : defaultDir,
          })
        }
        className="focus-ring -mx-2 inline-flex min-h-touch-target items-center gap-1.5 rounded-control px-2 text-caption font-semibold text-ink-2 hover:text-ink"
      >
        <span className="sr-only">{t("list.sortHeader", { column: label })}</span>
        <span aria-hidden="true">{label}</span>
        {active ? (
          <Arrow aria-hidden="true" className="size-4" strokeWidth={2.25} />
        ) : null}
      </button>
    </Th>
  );
}

/** "Meer tonen" under a list that has a next page: asks the server for one more page. */
export function ListMore({
  countKey,
  max,
  shown,
  hasMore,
}: {
  countKey: string;
  max: number;
  /** How many are on screen: said when the last page is reached and there is still more. */
  shown: number;
  hasMore: boolean;
}) {
  const { values, navigate, pending } = useListNav();
  const next = nextCount(values[countKey] ?? null, max);
  if (!hasMore) return null;
  return (
    <div className="flex flex-col items-start gap-2">
      {next ? (
        <Button
          variant="secondary"
          loading={pending}
          onClick={() => navigate({ [countKey]: next })}
        >
          {t("list.more")}
        </Button>
      ) : null}
      <p className="text-subhead text-ink-2">
        {next ? t("list.hasMore") : t("list.maxReached", { count: shown })}
      </p>
    </div>
  );
}

/** A search or filter that found nothing (not an empty list): says so and offers the way back. */
export function NoResults({
  kind = "people",
  search,
  onClear,
}: {
  kind?: "people" | "items";
  /** The search text, when that is (also) why nothing was found. */
  search?: string | undefined;
  /** Also clear the caller's own search text. */
  onClear?: () => void;
}) {
  const { clear, active } = useListNav();
  const searched = search?.trim() ?? "";
  // Only a search, no filters: talk about the word that was typed.
  const onlySearch = searched !== "" && active === 0;
  return (
    <div role="status" className="rounded-card bg-card shadow-card">
      <EmptyState
        icon={Search}
        title={
          onlySearch
            ? t("list.noResultsSearch", { value: searched })
            : t(kind === "people" ? "list.noResultsPeople" : "list.noResultsItems")
        }
        body={t(onlySearch ? "list.noResultsSearchBody" : "list.noResultsBody")}
        action={
          <Button
            variant="secondary"
            onClick={() => {
              onClear?.();
              if (active > 0) clear();
            }}
          >
            {t(onlySearch ? "list.clearSearch" : "list.clear")}
          </Button>
        }
      />
    </div>
  );
}
