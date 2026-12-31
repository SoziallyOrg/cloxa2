// The export form's card, shared with its loading screen.

/** The period, and beside it from 1024px the locations; under each other below that. */
export const EXPORT_COLUMNS =
  "grid gap-7 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start lg:gap-x-10 xl:grid-cols-[minmax(0,34rem)_minmax(0,1fr)]";

/** The dates, in words or as two fields. */
export const EXPORT_DATES = "min-w-0";

/** The locations as checkboxes, as many beside each other as fit with their whole name. */
export const EXPORT_SITES = "flex flex-wrap gap-x-8 [&>*]:max-w-full";
