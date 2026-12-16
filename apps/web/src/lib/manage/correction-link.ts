/**
 * The link into a manager's correction ("Oplossen", "Aanpassen"): building it
 * and reading it back. Pure. Everything in the query string is only a
 * suggestion for the form; the database decides what is allowed.
 */
import { z } from "zod";

import { mondayOfWeekParam } from "./week";

/** Where a saved correction returns to: a fixed choice, never a free URL. */
export const CORRECTION_RETURNS = ["vandaag", "medewerker", "week"] as const;
export type CorrectionReturn = (typeof CORRECTION_RETURNS)[number];

export function correctionReturn(value: unknown): CorrectionReturn {
  return value === "vandaag" || value === "week" ? value : "medewerker";
}

const dateSchema = z.iso.date();

/**
 * Where a manager came from when opening an employee's page, so "back" leads
 * there again. A fixed choice, like `CORRECTION_RETURNS`: the URL only carries
 * these words plus a validated week, site id or team filter, never a name,
 * free text or a URL.
 */
export const EMPLOYEE_ORIGINS = ["vandaag", "week", "team"] as const;
export type EmployeeOrigin = (typeof EMPLOYEE_ORIGINS)[number];

/** The filters of the Team page (`?toon=`). `actief` is the default. */
export const TEAM_FILTERS = ["actief", "uitgenodigd", "uit-dienst"] as const;
export type TeamFilter = (typeof TEAM_FILTERS)[number];

export interface EmployeeReturn {
  readonly from: EmployeeOrigin | null;
  /** Week origin: the ISO week (`manageWeek` label), validated. */
  readonly week: string | null;
  /** Vandaag and Week origin: the site filter (uuid). */
  readonly site: string | null;
  /** Team origin: the filter that was on. */
  readonly team: TeamFilter | null;
}

export interface CorrectionPrefill {
  /** `YYYY-MM-DD`: the day to fix; `null` when none (or an invalid one) came along. */
  readonly date: string | null;
  /** `?soort=einde`: a forgotten clock-out on `date`. Needs a valid `date`. */
  readonly forgotClockOut: boolean;
  readonly returnTo: CorrectionReturn;
  /** `?week=` (ISO week of the day, validated) and `?site=` (uuid): where the week view returns to. */
  readonly week: string | null;
  readonly site: string | null;
  /** The employee page's own origin (`?van=`), kept when the correction returns there. */
  readonly origin: EmployeeReturn;
}

const first = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

/** Unknown or invalid values are ignored, never an error. */
export function parseCorrectionPrefill(
  params: Readonly<Record<string, string | string[] | undefined>>,
  /** Days outside `earliest`..`latest` (`YYYY-MM-DD`) are ignored too. */
  bounds?: { earliest: string; latest: string },
): CorrectionPrefill {
  const parsed = dateSchema.safeParse(first(params.datum));
  const date =
    parsed.success &&
    (bounds === undefined ||
      (parsed.data >= bounds.earliest && parsed.data <= bounds.latest))
      ? parsed.data
      : null;
  return {
    date,
    forgotClockOut: date !== null && first(params.soort) === "einde",
    returnTo: correctionReturn(first(params.terug)),
    ...weekReturn(params),
    origin: parseEmployeeReturn(params),
  };
}

/** `?van=`, `?week=`, `?site=` and `?toon=`: each only when it is valid, else `null`. */
export function parseEmployeeReturn(
  params: Readonly<Record<string, string | string[] | undefined>>,
): EmployeeReturn {
  const from = EMPLOYEE_ORIGINS.find((origin) => origin === first(params.van)) ?? null;
  const team = TEAM_FILTERS.find((filter) => filter === first(params.toon)) ?? null;
  return { from, ...weekReturn(params), team };
}

/** `/manage` (Vandaag), keeping the site filter. */
export function vandaagHref(
  site: string | null | undefined,
  extra: Readonly<Record<string, string>> = {},
): string {
  const query = new URLSearchParams(extra);
  if (site) query.set("site", site);
  return query.size > 0 ? `/manage?${query.toString()}` : "/manage";
}

/** `/manage/team`, keeping a non-default filter. */
export function teamHref(filter: TeamFilter | null | undefined): string {
  return filter && filter !== "actief" ? `/manage/team?toon=${filter}` : "/manage/team";
}

/** The origin's own query parameters: only those that belong to it. */
function originQuery(origin: Partial<EmployeeReturn>): URLSearchParams {
  const query = new URLSearchParams();
  if (!origin.from) return query;
  query.set("van", origin.from);
  if (origin.from === "week" && origin.week) query.set("week", origin.week);
  if (origin.from !== "team" && origin.site) query.set("site", origin.site);
  if (origin.from === "team" && origin.team && origin.team !== "actief") {
    query.set("toon", origin.team);
  }
  return query;
}

/** An employee's page, remembering where it was opened from. */
export function employeeHref(
  employeeId: string,
  origin: Partial<EmployeeReturn> = {},
  extra: Readonly<Record<string, string>> = {},
): string {
  const query = originQuery(origin);
  for (const [key, value] of Object.entries(extra)) query.set(key, value);
  const suffix = query.size > 0 ? `?${query.toString()}` : "";
  return `/manage/medewerker/${employeeId}${suffix}`;
}

/** Where "back" on an employee's page goes, and which place it names. */
export function employeeBackTarget(origin: Partial<EmployeeReturn>): {
  href: string;
  place: EmployeeOrigin;
} {
  if (origin.from === "vandaag") {
    return { href: vandaagHref(origin.site), place: "vandaag" };
  }
  if (origin.from === "week") {
    return { href: weekHref(origin.week, origin.site), place: "week" };
  }
  return { href: teamHref(origin.team), place: "team" };
}

/** The week view's `?week=` and `?site=`, only when they are valid. */
export function weekReturn(
  params: Readonly<Record<string, string | string[] | undefined>>,
): { week: string | null; site: string | null } {
  const week = first(params.week);
  const site = z.uuid().safeParse(first(params.site));
  return {
    week: mondayOfWeekParam(week) !== null ? (week ?? null) : null,
    site: site.success ? site.data : null,
  };
}

/** `/manage/week` with the week and site to return to. */
export function weekHref(
  week: string | null | undefined,
  site: string | null | undefined,
  extra: Readonly<Record<string, string>> = {},
): string {
  const query = new URLSearchParams(extra);
  if (week) query.set("week", week);
  if (site) query.set("site", site);
  return query.size > 0 ? `/manage/week?${query.toString()}` : "/manage/week";
}

export interface CorrectionHrefOptions {
  readonly date?: string;
  readonly forgotClockOut?: boolean;
  readonly returnTo?: CorrectionReturn;
  /** Week and Vandaag: the week and site to come back to. */
  readonly week?: string | null;
  readonly site?: string | null;
  /** Back to the employee's page: where that page itself was opened from. */
  readonly origin?: Partial<EmployeeReturn>;
}

export function correctionHref(
  employeeId: string,
  {
    date,
    forgotClockOut = false,
    returnTo,
    week,
    site,
    origin,
  }: CorrectionHrefOptions = {},
): string {
  const query = new URLSearchParams();
  if (forgotClockOut && date) query.set("soort", "einde");
  if (date) query.set("datum", date);
  if (returnTo) query.set("terug", returnTo);
  if (returnTo === "week") {
    if (week) query.set("week", week);
    if (site) query.set("site", site);
  }
  // Vandaag keeps its site filter.
  if (returnTo === "vandaag" && site) query.set("site", site);
  if (returnTo === "medewerker" && origin) {
    for (const [key, value] of originQuery(origin)) query.set(key, value);
  }
  const suffix = query.size > 0 ? `?${query.toString()}` : "";
  return `/manage/medewerker/${employeeId}/correctie${suffix}`;
}

/** Where to go after saving, and the value `?gecorrigeerd=` carries (the employee's id). */
export function correctionDoneHref(
  returnTo: CorrectionReturn,
  employeeId: string,
  back: Partial<EmployeeReturn> = {},
): string {
  const done = `gecorrigeerd=${encodeURIComponent(employeeId)}`;
  const base =
    returnTo === "vandaag"
      ? vandaagHref(back.site)
      : returnTo === "week"
        ? weekHref(back.week, back.site)
        : employeeHref(employeeId, back);
  return `${base}${base.includes("?") ? "&" : "?"}${done}`;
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
