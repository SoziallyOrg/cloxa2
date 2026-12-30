import { cx } from "../ui/cx";

/*
 * The day list follows its own width, not the window's (the list is an
 * `@container`): with the detail column open a laptop leaves it as little room
 * as a tablet does.
 *
 * - Below 43.5rem: compact rows, two columns.
 * - From 43.5rem: a table (Dag, Start, Einde, Pauze, Gewerkt, Gepland,
 *   Bekijken), with a day's tags under the date.
 * - From 50.5rem: Status gets its own column, before Bekijken.
 *
 * The minimum widths fit "nog bezig" under Einde and "08:00–12:00," under Gepland (a
 * day in two parts takes two lines) on one line; with the gaps and the padding they add
 * up to those two points.
 */
export const HOURS_TABLE_COLUMNS = cx(
  "@[43.5rem]:grid-cols-[minmax(5.75rem,1.1fr)_minmax(3.25rem,.8fr)_minmax(5.25rem,1fr)_minmax(4rem,.8fr)_minmax(6rem,1.1fr)_minmax(6.75rem,1.2fr)_6rem]",
  "@[50.5rem]:grid-cols-[minmax(5.75rem,1.1fr)_minmax(3.25rem,.8fr)_minmax(5.25rem,1fr)_minmax(4rem,.8fr)_minmax(6rem,1.1fr)_minmax(6.75rem,1.2fr)_minmax(6rem,1fr)_6rem]",
);
export const HOURS_COMPACT_ROW =
  "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 rounded-control px-4 py-3 @[43.5rem]:hidden";
export const HOURS_TABLE_ROW = cx(
  "hidden items-center gap-x-3 rounded-control px-4 py-3 @[43.5rem]:grid",
  HOURS_TABLE_COLUMNS,
);
/** A cell of the Status column. */
export const HOURS_STATUS_CELL = "hidden @[50.5rem]:block";
/**
 * The page by its own width: the week and its days, and beside them from 68rem what goes
 * with it (the schedule, the download). Below that these stand under the days.
 */
export const HOURS_GRID =
  "grid gap-7 @[68rem]:grid-cols-[minmax(0,1fr)_22rem] @[68rem]:items-start";
export const HOURS_ASIDE = "@container flex min-w-0 flex-col gap-7";
/** The coming weeks: under each other in the column, two across when there is room. */
export const HOURS_SCHEDULE = "grid gap-6 @[42rem]:grid-cols-2 @[42rem]:items-start";
/** The week's total: one line, as high as it needs to be. */
export const HOURS_TOTAL =
  "flex flex-wrap items-baseline gap-x-5 gap-y-1 rounded-card bg-card px-5 py-4 shadow-card";
/** The tags under the date, while there is no Status column. */
export const HOURS_UNDER_DATE = "@[50.5rem]:hidden";
