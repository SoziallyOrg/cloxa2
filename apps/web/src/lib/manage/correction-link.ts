/**
 * The links between an overview, a person's page and the correction wizard:
 * building them and reading them back, so "back" and a saved correction always
 * return to the list somebody came from, with its filters on. Pure.
 *
 * Everything in the query string is a fixed word, an id or a date, checked
 * again when it is read: never a name, free text or a URL.
 */
import { z } from "zod";

import type { CatalogKey } from "@cloxa/i18n";

import {
  overviewHref,
  overviewLabel,
  overviewQuery,
  OVERVIEWS,
  parseOverview,
  type OverviewState,
} from "./overviews";

/** Where a saved correction returns to: a fixed choice, never a free URL. */
export const CORRECTION_RETURNS = ["vandaag", "medewerker", "week"] as const;
export type CorrectionReturn = (typeof CORRECTION_RETURNS)[number];

export function correctionReturn(value: unknown): CorrectionReturn {
  return value === "vandaag" || value === "week" ? value : "medewerker";
}

const dateSchema = z.iso.date();

type RawParams = Readonly<Record<string, string | string[] | undefined>>;

const first = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

function parseDate(value: string | string[] | undefined): string | null {
  const parsed = dateSchema.safeParse(first(value));
  return parsed.success ? parsed.data : null;
}

/** The overview a person's page was opened from (`?van=`), or null for a bookmark. */
export function parseEmployeeReturn(params: RawParams): OverviewState | null {
  const place = OVERVIEWS.find((overview) => overview === first(params.van));
  return place ? parseOverview(place, params) : null;
}

/** An employee's page, remembering where it was opened from. */
export function employeeHref(
  employeeId: string,
  origin: OverviewState | null = null,
  extra: Readonly<Record<string, string>> = {},
): string {
  return personHref(`/manage/medewerker/${employeeId}`, origin, extra);
}

/** The person's schedule editor; back leads to their page, and from there to `origin`. */
export function scheduleHref(
  employeeId: string,
  origin: OverviewState | null = null,
): string {
  return personHref(`/manage/medewerker/${employeeId}/rooster`, origin);
}

function originQuery(origin: OverviewState | null): URLSearchParams {
  const query = new URLSearchParams();
  if (origin === null) return query;
  query.set("van", origin.place);
  for (const [key, value] of overviewQuery(origin)) query.set(key, value);
  return query;
}

function personHref(
  path: string,
  origin: OverviewState | null,
  extra: Readonly<Record<string, string>> = {},
): string {
  const query = originQuery(origin);
  for (const [key, value] of Object.entries(extra)) query.set(key, value);
  return query.size > 0 ? `${path}?${query.toString()}` : path;
}

/** Where "back" on an employee's page goes, and the name of that place. */
export function employeeBackTarget(origin: OverviewState | null): {
  href: string;
  label: CatalogKey;
} {
  const target = origin ?? { place: "team" as const };
  return { href: overviewHref(target), label: overviewLabel(target.place) };
}

/** Everything that says where the correction wizard returns to. */
export interface ReturnPlace {
  readonly returnTo: CorrectionReturn;
  /**
   * `vandaag` and `week`: that overview as it was. `medewerker`: the overview
   * the person's page itself was opened from, null for a bookmark.
   */
  readonly origin: OverviewState | null;
  /** `medewerker`: the last day of the two weeks that were on screen (`?tot=`). */
  readonly tot: string | null;
}

export function parseReturnPlace(params: RawParams): ReturnPlace {
  const returnTo = correctionReturn(first(params.terug));
  if (returnTo !== "medewerker") {
    return { returnTo, origin: parseOverview(returnTo, params), tot: null };
  }
  return {
    returnTo,
    origin: parseEmployeeReturn(params),
    tot: parseDate(params.tot),
  };
}

/** A `ReturnPlace` as query parameters: what `parseReturnPlace` reads back. */
export function returnQuery({
  returnTo,
  origin,
  tot,
}: ReturnPlace): Record<string, string> {
  const query = new URLSearchParams();
  query.set("terug", returnTo);
  if (returnTo === "medewerker") {
    for (const [key, value] of originQuery(origin)) query.set(key, value);
    if (tot) query.set("tot", tot);
  } else if (origin) {
    for (const [key, value] of overviewQuery(origin)) query.set(key, value);
  }
  return Object.fromEntries(query);
}

/** The address the wizard's "back" leads to. */
export function returnHref(
  { returnTo, origin, tot }: ReturnPlace,
  employeeId: string,
  extra: Readonly<Record<string, string>> = {},
): string {
  return returnTo === "medewerker"
    ? employeeHref(employeeId, origin, { ...(tot ? { tot } : {}), ...extra })
    : overviewHref(origin ?? { place: returnTo }, extra);
}

/** Where to go after saving; `?gecorrigeerd=` carries the employee's id. */
export function correctionDoneHref(place: ReturnPlace, employeeId: string): string {
  return returnHref(place, employeeId, { gecorrigeerd: employeeId });
}

export interface CorrectionPrefill extends ReturnPlace {
  /** `YYYY-MM-DD`: the day to fix; `null` when none (or an invalid one) came along. */
  readonly date: string | null;
  /** `?soort=einde`: a forgotten clock-out on `date`. Needs a valid `date`. */
  readonly forgotClockOut: boolean;
}

/** Unknown or invalid values are ignored, never an error. */
export function parseCorrectionPrefill(
  params: RawParams,
  /** Days outside `earliest`..`latest` (`YYYY-MM-DD`) are ignored too. */
  bounds?: { earliest: string; latest: string },
): CorrectionPrefill {
  const parsed = parseDate(params.datum);
  const date =
    parsed !== null &&
    (bounds === undefined || (parsed >= bounds.earliest && parsed <= bounds.latest))
      ? parsed
      : null;
  return {
    date,
    forgotClockOut: date !== null && first(params.soort) === "einde",
    ...parseReturnPlace(params),
  };
}

export interface CorrectionHrefOptions {
  readonly date?: string;
  readonly forgotClockOut?: boolean;
  /** Where saving and "back" lead: the overview itself, or the person's page. */
  readonly returnTo?: CorrectionReturn;
  readonly origin?: OverviewState | null;
  readonly tot?: string | null;
}

export function correctionHref(
  employeeId: string,
  {
    date,
    forgotClockOut = false,
    returnTo,
    origin = null,
    tot = null,
  }: CorrectionHrefOptions = {},
): string {
  const query = new URLSearchParams();
  if (forgotClockOut && date) query.set("soort", "einde");
  if (date) query.set("datum", date);
  if (returnTo) {
    for (const [key, value] of Object.entries(returnQuery({ returnTo, origin, tot }))) {
      query.set(key, value);
    }
  }
  const suffix = query.size > 0 ? `?${query.toString()}` : "";
  return `/manage/medewerker/${employeeId}/correctie${suffix}`;
}

/** `?gecorrigeerd=` as an employee id, or `null`. */
export function correctedEmployeeId(value: unknown): string | null {
  const parsed = z.uuid().safeParse(Array.isArray(value) ? value[0] : value);
  return parsed.success ? parsed.data : null;
}

interface SiteEvent {
  readonly siteId: string;
  readonly occurredAt: number;
}

/**
 * The site to propose: where the last registration of the day was made (or,
 * without a day, the latest one), if the employee still works there; else the
 * first assigned site.
 */
export function defaultSiteId(
  events: readonly SiteEvent[],
  sites: readonly { id: string }[],
  dayOf: (at: number) => string,
  date: string | null,
): string | null {
  const candidates =
    date === null ? events : events.filter((e) => dayOf(e.occurredAt) === date);
  const latest = candidates.reduce<SiteEvent | null>(
    (best, event) =>
      best === null || event.occurredAt > best.occurredAt ? event : best,
    null,
  );
  return sites.find((site) => site.id === latest?.siteId)?.id ?? sites[0]?.id ?? null;
}
