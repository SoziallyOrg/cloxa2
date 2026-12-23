// Which Team columns show at which width of the table's own container, and how
// wide they are (the table is `table-fixed`). Shared by the table and its
// loading skeleton so both have the same columns. Status and actions are as wide
// as what they hold ("Nog geen pincode", "Bekijken"); at every breakpoint the
// percentages fit in what those two leave, so nothing runs out of its cell.
export const TEAM_COLUMN_CLASS = {
  name: "w-[40%] @xl:w-[30%] @3xl:w-[24%] @4xl:w-[18%] @min-[60rem]:w-[15%] @min-[92rem]:w-[18%]",
  role: "hidden @3xl:table-cell @3xl:w-[17%] @4xl:w-[15%] @min-[60rem]:w-[13%] @min-[92rem]:w-[14%]",
  statute:
    "hidden @xl:table-cell @xl:w-[22%] @3xl:w-[19%] @4xl:w-[17%] @min-[60rem]:w-[15%] @min-[92rem]:w-[14%]",
  site: "hidden @min-[60rem]:table-cell @min-[60rem]:w-[13%] @min-[92rem]:w-[18%]",
  status: "w-44",
  lastClock:
    "hidden @4xl:table-cell @4xl:w-[16%] @min-[60rem]:w-[12%] @min-[92rem]:w-[15%]",
  actions: "w-32",
} as const;

/**
 * "Uitgenodigd": the actions column holds "Opnieuw versturen" and "Intrekken",
 * its chips are short, and the other columns give way.
 */
export const TEAM_INVITED_COLUMN_CLASS = {
  name: "w-[40%] @xl:w-[24%] @3xl:w-[22%] @4xl:w-[17%] @min-[60rem]:w-[15%] @min-[92rem]:w-[17%]",
  role: "hidden @3xl:table-cell @3xl:w-[15%] @4xl:w-[13%] @min-[60rem]:w-[12%] @min-[92rem]:w-[14%]",
  statute:
    "hidden @xl:table-cell @xl:w-[21%] @3xl:w-[17%] @4xl:w-[15%] @min-[60rem]:w-[14%]",
  site: "hidden @min-[60rem]:table-cell @min-[60rem]:w-[12%] @min-[92rem]:w-[17%]",
  status: "w-36",
  lastClock:
    "hidden @4xl:table-cell @4xl:w-[15%] @min-[60rem]:w-[10%] @min-[92rem]:w-[14%]",
  actions: "w-52",
} as const;
