// The export form's card, shared with its loading screen.

/** The period, and beside it from 1024px the locations; under each other below that. */
export const EXPORT_COLUMNS =
  "grid gap-7 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start lg:gap-x-10 xl:grid-cols-[minmax(0,34rem)_minmax(0,1fr)]";

/** The dates in words or as two fields: as high for both, so the page does not jump. */
export const EXPORT_DATES = "min-h-[4.875rem]";

/** The locations as checkboxes, as many beside each other as fit. */
export const EXPORT_SITES =
  "grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-x-5";
