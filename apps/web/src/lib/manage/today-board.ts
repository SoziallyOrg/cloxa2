/**
 * Pure presentation rules for the Vandaag board (docs/design.md, "Day
 * timeline"): which status group a person is in, what colour their bar has,
 * which side-panel tab is showing. No I/O; the attention and count rules
 * themselves stay in `attention.ts` and `board-counts.ts`.
 */
import type { CatalogKey } from "@cloxa/i18n";

import type { StatTone } from "@/components/ui/StatBlock";

import type { AttentionReason } from "./attention";

/**
 * Where someone is right now. Exclusive: everybody is in exactly one of the
 * three. "Aandacht" is not a place but a flag (`hasAttention`) that sits on
 * top of any of them, so the numbers never contradict each other.
 */
export type StatusGroup = "working" | "break" | "idle";

/** Phones list groups in this order; an empty group is left out. */
export const GROUP_ORDER: readonly StatusGroup[] = ["working", "break", "idle"];

export interface GroupInput {
  /** A shift is open right now. */
  readonly open: boolean;
  readonly onBreak: boolean;
}

/**
 * Whether a person's live status needs attention. A flag on a past, closed
 * shift (`reviewShift`) is listed with its link but leaves today's bar tone
 * alone: it is not something happening now.
 */
export function hasLiveAttention(
  items: readonly { readonly reason: AttentionReason }[] | undefined,
): boolean {
  return items?.some((item) => item.reason !== "reviewShift") ?? false;
}

export function statusGroup(input: GroupInput): StatusGroup {
  if (input.open) return input.onBreak ? "break" : "working";
  return "idle";
}

/** `?toon=`: the status blocks on Vandaag as filters. */
export const TODAY_FILTERS = ["werkt", "pauze", "niet-bezig", "aandacht"] as const;
export type TodayFilter = (typeof TODAY_FILTERS)[number];

export interface FilterablePerson {
  readonly group: StatusGroup;
  /** Anything to look at: the same rule that makes the "aandacht" number. */
  readonly hasAttention: boolean;
}

const GROUP_OF_FILTER = {
  werkt: "working",
  pauze: "break",
  "niet-bezig": "idle",
} as const;

export function matchesTodayFilter(
  person: FilterablePerson,
  filter: TodayFilter | null,
): boolean {
  if (filter === null) return true;
  if (filter === "aandacht") return person.hasAttention;
  return person.group === GROUP_OF_FILTER[filter];
}

/** The blocks in the order they are shown: filter, tone, number and the word's catalog key. */
export function todayCountsOrder(counts: TodayCounts) {
  return [
    {
      filter: "werkt",
      tone: "forest",
      value: counts.working,
      labelKey: "manageToday.statWorking",
    },
    {
      filter: "pauze",
      tone: "break",
      value: counts.onBreak,
      labelKey: "manageToday.statBreak",
    },
    {
      filter: "niet-bezig",
      tone: "idle",
      value: counts.idle,
      labelKey: "manageToday.statIdle",
    },
    {
      filter: "aandacht",
      tone: "danger",
      value: counts.attention,
      labelKey: "manageToday.statAttention",
    },
  ] as const satisfies readonly {
    filter: TodayFilter;
    tone: StatTone;
    value: number;
    labelKey: CatalogKey;
  }[];
}

export interface TodayCounts {
  readonly working: number;
  readonly onBreak: number;
  readonly idle: number;
  readonly attention: number;
}

/** The four numbers, counted from the same people the filters show. */
export function todayCounts(people: readonly FilterablePerson[]): TodayCounts {
  return {
    working: people.filter((person) => person.group === "working").length,
    onBreak: people.filter((person) => person.group === "break").length,
    idle: people.filter((person) => person.group === "idle").length,
    attention: people.filter((person) => person.hasAttention).length,
  };
}

export type TrackTone = "working" | "done" | "attention";

/**
 * Forest while working, grey once finished, red when an open shift needs
 * attention (forgotten clock-out, long break). Breaks are always amber.
 */
export function trackTone(input: { open: boolean; hasAttention: boolean }): TrackTone {
  if (!input.open) return "done";
  return input.hasAttention ? "attention" : "working";
}

export function groupPeople<T extends { readonly group: StatusGroup }>(
  people: readonly T[],
): { group: StatusGroup; people: T[] }[] {
  return GROUP_ORDER.map((group) => ({
    group,
    people: people.filter((person) => person.group === group),
  })).filter((entry) => entry.people.length > 0);
}

export type PanelTabId = "person" | "requests";

/**
 * Which side-panel tab shows. A tab the user picked stays. Otherwise a
 * selected person shows "Medewerker"; with nobody selected, waiting
 * requests come first, else "Medewerker" with its hint.
 */
export function activePanelTab(input: {
  choice: PanelTabId | null;
  selectedId: string | null;
  pendingCount: number;
  /** People flagged "aandacht nodig": their cards live in the requests tab. */
  flaggedCount?: number;
}): PanelTabId {
  if (input.choice !== null) return input.choice;
  if (input.selectedId !== null) return "person";
  return input.pendingCount > 0 || (input.flaggedCount ?? 0) > 0
    ? "requests"
    : "person";
}

export interface TileChange {
  readonly beforeLabel: string | null;
  readonly afterLabel: string | null;
}

/**
 * The "Was" and "Wordt" tiles of a correction request: the times before and
 * after, joined ("12:00–12:30"). `null` means nothing there ("geen" for was,
 * "verwijderd" for wordt); the caller words it.
 */
export function requestTiles(changes: readonly TileChange[]): {
  was: string | null;
  wordt: string | null;
} {
  const join = (labels: readonly (string | null)[]) => {
    const present = labels.filter((label): label is string => label !== null);
    return present.length === 0 ? null : present.join("–");
  };
  return {
    was: join(changes.map((change) => change.beforeLabel)),
    wordt: join(changes.map((change) => change.afterLabel)),
  };
}
