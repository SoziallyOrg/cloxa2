import { cx } from "../ui/cx";

// One grid serves both layouts: two columns per day on a phone, the table's
// seven columns from 1024px (Dag, Start, Einde, Pauze, Gewerkt, Gepland, Status).
export const HOURS_LG_COLUMNS =
  "lg:grid-cols-[minmax(5.5rem,1.1fr)_minmax(4rem,.8fr)_minmax(5rem,1fr)_minmax(4rem,.8fr)_minmax(6rem,1.1fr)_minmax(7rem,1.2fr)_minmax(4.5rem,1fr)]";
export const HOURS_ROW_GRID = cx(
  "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 lg:gap-x-3",
  HOURS_LG_COLUMNS,
);
export const HOURS_HEAD_CELL =
  "text-caption font-bold tracking-wide text-ink-2 uppercase";
