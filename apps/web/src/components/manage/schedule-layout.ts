// The week card of the schedule editor, shared with its loading screen.

/**
 * One day. Below 1024px its name and total stand above its hours; from there the three
 * stand beside each other and the whole week fits on the screen.
 */
export const SCHEDULE_DAY =
  "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1 border-t border-line px-4 py-3 first:border-t-0 lg:grid-cols-[7rem_minmax(0,1fr)_6rem] lg:px-5";

/** The name and the total, level with the first line of hours. */
export const SCHEDULE_DAY_NAME = "flex items-center text-body font-bold lg:min-h-row";
export const SCHEDULE_DAY_TOTAL =
  "flex items-center justify-end text-callout whitespace-nowrap text-ink-2 tabular-nums lg:col-start-3 lg:row-start-1 lg:min-h-row";

export const SCHEDULE_DAY_HOURS =
  "col-span-2 flex min-w-0 flex-col gap-2 lg:col-span-1 lg:col-start-2 lg:row-start-1";
export const SCHEDULE_DAY_BLOCKS = "flex flex-wrap items-start gap-x-6 gap-y-2";

/** One block: from, to and "verwijder" on one line, as wide as the phone. */
export const SCHEDULE_BLOCK = "flex w-full min-w-0 flex-col gap-1 sm:w-auto";
export const SCHEDULE_TIME_WIDTH = "min-w-0 flex-1 sm:w-32! sm:flex-none";
