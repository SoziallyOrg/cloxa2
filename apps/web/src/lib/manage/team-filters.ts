/**
 * Team list: which criteria exist, which apply on which segment, and the
 * filtering and sorting itself. Pure. The URL carries structured values only
 * (segment, site id, statute, access, sort); the name/code search is local.
 */
import type { ListSpec, ListValues } from "@/lib/list/filter-state";

import { STATUTE_OPTIONS } from "./labels";

/** The three lists of the Team page (`?toon=`). `actief` is the default. */
export const TEAM_SEGMENTS = ["actief", "uitgenodigd", "uit-dienst"] as const;
export type TeamSegment = (typeof TEAM_SEGMENTS)[number];

export const TEAM_ACCESS = [
  "actief",
  "uitgenodigd",
  "geschorst",
  "geen-pincode",
] as const;
export type TeamAccess = (typeof TEAM_ACCESS)[number];

export const TEAM_SORTS = ["naam", "klok", "vertrek"] as const;
export type TeamSort = (typeof TEAM_SORTS)[number];

export const TEAM_SPEC = {
  toon: { kind: "enum", values: TEAM_SEGMENTS, fallback: "actief" },
  site: { kind: "id" },
  statuut: { kind: "enum", values: STATUTE_OPTIONS.map((option) => option.value) },
  toegang: { kind: "enum", values: TEAM_ACCESS },
  sort: { kind: "enum", values: TEAM_SORTS, fallback: "naam" },
  dir: { kind: "enum", values: ["asc", "desc"], fallback: "asc" },
} as const satisfies ListSpec;

/** The keys that are filters (chips, "Wis filters"); the segment and the sort are not. */
export const TEAM_FILTER_KEYS = ["site", "statuut", "toegang"] as const;

/** Sorts that make sense on a segment; "laatste klok" needs people who clock. */
export const SEGMENT_SORTS: Record<TeamSegment, readonly TeamSort[]> = {
  actief: ["naam", "klok"],
  uitgenodigd: ["naam"],
  "uit-dienst": ["naam", "vertrek"],
};

/** The direction a first press on a column heading starts with: names A to Z, dates newest first. */
export const DEFAULT_DIR: Record<TeamSort, "asc" | "desc"> = {
  naam: "asc",
  klok: "desc",
  vertrek: "desc",
};

export interface TeamFilterRow {
  readonly name: string;
  readonly statute: string | null;
  /** Null when this viewer cannot know it: no access filter finds the person. */
  readonly access: TeamAccess | null;
  readonly siteIds: readonly string[];
  /** Epoch ms of the last registration; null when none in the last 14 days. */
  readonly lastClockMs: number | null;
  /** `YYYY-MM-DD` of the last day in service; null while in service. */
  readonly leftAt: string | null;
}

/**
 * The "Toegang" choices this viewer can be answered. A manager may read only
 * their own membership (RLS), so who is invited, active or suspended stays unknown.
 */
export function accessChoices(canSeeRoles: boolean): readonly TeamAccess[] {
  return canSeeRoles ? TEAM_ACCESS : ["geen-pincode"];
}

/** `values` without an access filter this viewer cannot be answered. */
export function answerableValues(values: ListValues, canSeeRoles: boolean): ListValues {
  const offered: readonly string[] = accessChoices(canSeeRoles);
  return values.toegang && !offered.includes(values.toegang)
    ? { ...values, toegang: null }
    : values;
}

/** The sort and direction that really apply on this segment (junk falls back to name A-Z). */
export function effectiveSort(
  segment: TeamSegment,
  values: ListValues,
): { sort: TeamSort; dir: "asc" | "desc" } {
  const requested = TEAM_SORTS.find((sort) => sort === values.sort) ?? "naam";
  if (!SEGMENT_SORTS[segment].includes(requested)) return { sort: "naam", dir: "asc" };
  return { sort: requested, dir: values.dir === "desc" ? "desc" : "asc" };
}

export function filterTeam<T extends TeamFilterRow>(
  rows: readonly T[],
  segment: TeamSegment,
  values: ListValues,
): T[] {
  const site = values.site ?? null;
  const statute = values.statuut ?? null;
  // The access filter only exists on "Actief": the other segments are one access each.
  const access = segment === "actief" ? (values.toegang ?? null) : null;
  return rows.filter(
    (row) =>
      (site === null || row.siteIds.includes(site)) &&
      (statute === null || row.statute === statute) &&
      (access === null || row.access === access),
  );
}

/** Sorts a copy; people without a value come last in either direction, ties by name. */
export function sortTeam<T extends TeamFilterRow>(
  rows: readonly T[],
  sort: TeamSort,
  dir: "asc" | "desc",
): T[] {
  const sign = dir === "asc" ? 1 : -1;
  const byName = (a: T, b: T) => a.name.localeCompare(b.name, "nl-BE");
  const compare = (a: T, b: T): number => {
    if (sort === "naam") return sign * byName(a, b);
    const left = sort === "klok" ? a.lastClockMs : (a.leftAt ?? null);
    const right = sort === "klok" ? b.lastClockMs : (b.leftAt ?? null);
    if (left === null && right === null) return byName(a, b);
    if (left === null) return 1;
    if (right === null) return -1;
    if (left === right) return byName(a, b);
    return sign * (left < right ? -1 : 1);
  };
  return [...rows].sort(compare);
}
