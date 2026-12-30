// Which Team columns show at which width of the table's own container, and how
// wide they are (the table is `table-fixed`). Shared by the table and its
// loading skeleton so both have the same columns. Every column is as wide as the
// longest word it holds ("Leidinggevende", "Hoofdvestiging", "Nog geen pincode"); the
// name has no width of its own and takes all the room that is left.
export const TEAM_COLUMN_CLASS = {
  name: "",
  role: "hidden @3xl:table-cell w-40",
  statute: "hidden @xl:table-cell w-36",
  site: "hidden @min-[65rem]:table-cell w-39 @min-[92rem]:w-[18%]",
  status: "w-44",
  lastClock: "hidden @4xl:table-cell w-32 @min-[72rem]:w-42",
  actions: "w-32",
} as const;

/**
 * "Uitgenodigd": the actions column holds "Opnieuw versturen" and "Intrekken",
 * its chips are short, and there is no last registration: the name gets that
 * room, for the address and the end date under it.
 */
export const TEAM_INVITED_COLUMN_CLASS = {
  name: "",
  role: "hidden @4xl:table-cell w-40",
  statute: "hidden @2xl:table-cell w-36",
  site: "hidden @min-[65rem]:table-cell w-39 @min-[92rem]:w-[17%]",
  status: "w-36",
  // Side by side where the table has the room, else under each other.
  actions: "w-56 @min-[80rem]:w-[24rem]",
} as const;
