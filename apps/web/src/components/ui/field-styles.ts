/**
 * The outline of a toolbar field (search, select, "Filters"). Kept out of the
 * client toolbar so the loading skeleton draws the very same field.
 */
export const FIELD =
  "min-h-touch-target rounded-control border border-field bg-card text-body text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest";

/**
 * The main filter in a toolbar: beside "Filters" on a phone, else a fixed 240px
 * (a select box doesn't size to its options, see `Select`).
 */
export const TOOLBAR_SELECT_WIDTH = "min-w-0 flex-1 md:w-60 md:flex-none";
