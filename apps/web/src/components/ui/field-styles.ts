/**
 * The outline of a toolbar field (search, select, "Filters"). Kept out of the
 * client toolbar so the loading skeleton draws the very same field.
 */
export const FIELD =
  "min-h-touch-target rounded-control border border-field bg-card text-body text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest";

/** The box around an input that holds more than the input (`TimeInput`). */
export const FIELD_BOX =
  "min-h-control rounded-control border border-field bg-card has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-forest has-[input[aria-invalid]]:border-danger";

/**
 * The main filter in a toolbar: beside "Filters" on a phone, else a fixed 240px
 * (a select box doesn't size to its options, see `Select`).
 */
export const TOOLBAR_SELECT_WIDTH = "min-w-0 flex-1 md:w-60 md:flex-none";
