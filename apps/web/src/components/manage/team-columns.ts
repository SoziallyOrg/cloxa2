// Which Team columns show at which width of the table's own container. Shared
// by the table and its loading skeleton so both have the same columns.
export const TEAM_COLUMN_CLASS = {
  role: "hidden @3xl:table-cell",
  statute: "hidden @xl:table-cell",
  site: "hidden @4xl:table-cell",
  lastClock: "hidden @3xl:table-cell",
} as const;
