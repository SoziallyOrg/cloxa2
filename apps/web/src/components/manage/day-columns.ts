// Name, the track and hours + status. The Vandaag timeline's axis, rows and now
// line all use this grid, so the three always line up; its loading skeleton too.
// Container queries (`@xl`), not viewport ones: beside the 330px panel the main
// column can be narrow.
export const DAY_COLUMNS =
  "@xl:grid-cols-[minmax(8rem,11.5rem)_minmax(0,1fr)_minmax(8rem,13rem)]";
