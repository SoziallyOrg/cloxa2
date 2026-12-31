// The correction wizard's frame, shared with its loading screen.

/** One question, and from 1280px the answers so far beside it. */
export const WIZARD_GRID =
  "flex flex-1 flex-col xl:grid xl:flex-none xl:grid-cols-[minmax(0,1fr)_24rem] xl:grid-rows-[auto_1fr] xl:items-start 2xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]";

/** Between the question and the button on a phone; the right column on a wide screen. */
export const WIZARD_SUMMARY =
  "px-gutter pb-6 md:px-gutter-desktop xl:sticky xl:top-8 xl:col-start-2 xl:row-span-2 xl:row-start-1 xl:pl-0";

/** The bottom action: in reach of the thumb and above the tab bar on phones. */
export const WIZARD_ACTION =
  "sticky above-tab-bar mt-auto flex flex-col gap-3 bg-paper px-gutter pt-2 pb-4 md:static md:mt-0 md:bg-transparent md:px-gutter-desktop md:pb-10";
