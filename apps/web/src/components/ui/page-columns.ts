/*
 * How a page without a table uses the width of the window (docs/design.md,
 * "Layout"). The loading skeletons take the same constants, so a page and its
 * skeleton always have the same columns.
 *
 * A breakpoint of our own is written in rem (`min-[90rem]:`, 1440px): Tailwind puts
 * the ones in px before all of its own, so `lg:` would win from `min-[1440px]:`.
 */

/** The white card. */
export const CARD = "rounded-card bg-card p-5 shadow-card";

/** Cards of one kind: one on a phone, two across from 1024px, three from 1536px. */
export const CARD_GRID = "grid gap-3 lg:grid-cols-2 2xl:grid-cols-3";

/** The sections of Meer: under each other, three beside each other from 1440px. */
export const SECTION_COLUMNS =
  "flex flex-col gap-8 min-[90rem]:grid min-[90rem]:grid-cols-3 min-[90rem]:items-start min-[90rem]:gap-x-7";

/** The sections of Ik: under each other, two beside each other from 1280px. */
export const SECTION_PAIRS =
  "flex flex-col gap-8 xl:grid xl:grid-cols-2 xl:items-start xl:gap-x-7";

/**
 * A task, and beside it from 1280px what helps to do it: the explanation, what was
 * chosen so far, the versions before. Below that they stand under each other. With
 * nothing beside it the task takes the whole width.
 */
export const TASK_GRID =
  "flex flex-col gap-7 xl:grid xl:grid-cols-[minmax(0,1fr)_22rem] xl:items-start 2xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] xl:[&>:only-child]:col-span-full";
