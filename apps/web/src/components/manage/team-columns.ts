// Which Team columns show at which width of the table's own container, and how
// wide they are (the table is `table-fixed`). Shared by the table and its
// loading skeleton so both have the same columns. Per breakpoint the
// percentages leave room for the 80px actions column (48px button + padding),
// the longest chip ("Ander statuut", "Uitgenodigd") and "Medewerker" fit
// whole; long names clamp to two lines.
export const TEAM_COLUMN_CLASS = {
  name: "w-[40%] @xl:w-[30%] @3xl:w-[23%] @4xl:w-[20%]",
  role: "hidden @3xl:table-cell @3xl:w-[17%] @4xl:w-[14%]",
  statute: "hidden @xl:table-cell @xl:w-[24%] @3xl:w-[18%] @4xl:w-[15%]",
  site: "hidden @4xl:table-cell @4xl:w-[12%]",
  status: "w-[22%] @xl:w-[22%] @3xl:w-[15%] @4xl:w-[12%]",
  lastClock: "hidden @3xl:table-cell @3xl:w-[16%] @4xl:w-[15%]",
  actions: "w-20",
} as const;
