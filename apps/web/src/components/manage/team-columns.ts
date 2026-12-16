// Which Team columns show at which width of the table's own container, and how
// wide they are (the table is `table-fixed`). Shared by the table and its
// loading skeleton so both have the same columns. Per breakpoint the
// percentages leave room for the 80px actions column (48px button + padding),
// and the name gets the most space; long names clamp to two lines.
export const TEAM_COLUMN_CLASS = {
  name: "w-[40%] @xl:w-[34%] @3xl:w-[30%] @4xl:w-[27%]",
  role: "hidden @3xl:table-cell @3xl:w-[15%] @4xl:w-[13%]",
  statute: "hidden @xl:table-cell @xl:w-[18%] @3xl:w-[14%] @4xl:w-[12%]",
  site: "hidden @4xl:table-cell @4xl:w-[12%]",
  status: "w-[22%] @xl:w-[18%] @3xl:w-[15%] @4xl:w-[12%]",
  lastClock: "hidden @3xl:table-cell @3xl:w-[14%] @4xl:w-[14%]",
  actions: "w-20",
} as const;
