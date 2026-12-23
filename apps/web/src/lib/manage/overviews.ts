/**
 * The manager's overviews, and what the address bar of each may hold: ids and
 * fixed words, never a name. In one place, because a person's page and the
 * correction wizard carry the same values along to come back to the same list.
 * Pure.
 */
import type { CatalogKey } from "@cloxa/i18n";

import {
  listHref,
  parseListParams,
  type ListSpec,
  type ListValues,
} from "@/lib/list/filter-state";

import { TEAM_SPEC } from "./team-filters";
import { TODAY_FILTERS } from "./today-board";
import { mondayOfWeekParam, WEEK_SHOWS } from "./week";

export const TODAY_SPEC = {
  site: { kind: "id" },
  toon: { kind: "enum", values: TODAY_FILTERS },
} as const satisfies ListSpec;

/** The week itself (`?week=`) is not a filter: it travels next to these. */
export const WEEK_SPEC = {
  site: { kind: "id" },
  toon: { kind: "enum", values: WEEK_SHOWS },
} as const satisfies ListSpec;

export const QUESTIONS_MAX_PAGES = 10;
export const QUESTIONS_SPEC = {
  tab: { kind: "enum", values: ["pending", "decided"], fallback: "pending" },
  site: { kind: "id" },
  type: { kind: "enum", values: ["add", "adjust", "remove"] },
  besluit: { kind: "enum", values: ["approved", "rejected"] },
  meer: { kind: "count", max: QUESTIONS_MAX_PAGES },
} as const satisfies ListSpec;

export const OVERVIEWS = ["vandaag", "week", "team", "vragen"] as const;
export type Overview = (typeof OVERVIEWS)[number];

const PLACES: Readonly<
  Record<Overview, { path: string; spec: ListSpec; label: CatalogKey }>
> = {
  vandaag: { path: "/manage", spec: TODAY_SPEC, label: "manageToday.heading" },
  week: { path: "/manage/week", spec: WEEK_SPEC, label: "manageWeek.heading" },
  team: { path: "/manage/team", spec: TEAM_SPEC, label: "manageTeam.heading" },
  vragen: {
    path: "/manage/vragen",
    spec: QUESTIONS_SPEC,
    label: "manageVragen.heading",
  },
};

/** One overview as someone left it. */
export interface OverviewState {
  readonly place: Overview;
  /** The filters, as the overview's own spec reads them. */
  readonly filters?: ListValues;
  /** Week only: the ISO week (`2026-W40`). */
  readonly week?: string | null;
}

type RawParams = Readonly<Record<string, string | string[] | undefined>>;

const first = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

/** Reads `place`'s own values out of a query string; anything else is ignored. */
export function parseOverview(place: Overview, params: RawParams): OverviewState {
  const filters = parseListParams(PLACES[place].spec, params);
  if (place !== "week") return { place, filters };
  const week = first(params.week);
  return {
    place,
    filters,
    week: mondayOfWeekParam(week) === null ? null : (week ?? null),
  };
}

/** The overview's address, with its filters on. */
export function overviewHref(
  { place, filters = {}, week }: OverviewState,
  extra: Readonly<Record<string, string>> = {},
): string {
  const { path, spec } = PLACES[place];
  const href = listHref(
    path,
    spec,
    filters,
    {},
    place === "week" && week ? { week } : {},
  );
  const query = new URLSearchParams(extra).toString();
  if (query === "") return href;
  return `${href}${href.includes("?") ? "&" : "?"}${query}`;
}

/** The overview's values as query parameters, to carry them along in another link. */
export function overviewQuery(state: OverviewState): URLSearchParams {
  return new URL(overviewHref(state), "http://overview.invalid").searchParams;
}

/** The name on a "back" link. */
export function overviewLabel(place: Overview): CatalogKey {
  return PLACES[place].label;
}
