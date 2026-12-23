import type { ReactNode } from "react";

import { t } from "@cloxa/i18n";

import { DAY_COLUMNS } from "../manage/day-columns";
import { cx } from "./cx";
import { DataHead, DataTable, Td, Th, Tr } from "./DataTable";
import { FIELD, TOOLBAR_SELECT_WIDTH } from "./field-styles";

/*
 * Loading skeletons (docs/design.md, "Loading"). A skeleton has the geometry
 * of the page it becomes: the same wrappers, columns and breakpoints, built
 * from the real class constants where a component exports them. Only content
 * is a placeholder; real surfaces (cards, table headers, field outlines) and
 * static headings render as themselves. Neutral only: no status colours.
 */

export interface SkeletonProps {
  /** Size and shape only, e.g. "h-4 w-32" or "size-6 rounded-full". */
  className?: string;
}

/** A quiet, static placeholder block. The region around it does the pulsing. */
export function Skeleton({ className }: SkeletonProps) {
  return (
    <span aria-hidden="true" className={cx("block rounded-md bg-line", className)} />
  );
}

export interface SkeletonRegionProps {
  children: ReactNode;
  /** Layout of the content, e.g. "flex flex-col gap-5 px-gutter". */
  className?: string;
  /** The region fills the page's height (Klok, the kiosk). */
  fill?: boolean;
  /**
   * Shows at once instead of after a moment: for a part that keeps loading
   * where the page's own skeleton already was, so it never blinks away.
   */
  instant?: boolean;
}

/**
 * One independently loading region: one "Bezig met laden" for screen readers,
 * one pulse for the whole block, and a short delay before it fades in so a
 * fast navigation never flashes it. Under reduced motion it simply shows.
 */
export function SkeletonRegion({
  children,
  className,
  fill = false,
  instant = false,
}: SkeletonRegionProps) {
  return (
    <div
      role="status"
      className={cx(
        instant ? "motion-safe:animate-shimmer" : "motion-safe:animate-skeleton",
        fill && "flex flex-1 flex-col",
      )}
    >
      <span className="sr-only">{t("ui.loadingContent")}</span>
      <div aria-hidden="true" className={cx(fill && "flex flex-1 flex-col", className)}>
        {children}
      </div>
    </div>
  );
}

// Varied widths read as text, not as a grid of bars.
const TITLE_WIDTHS = ["w-2/5", "w-1/2", "w-1/3", "w-3/5", "w-[45%]"];
const SUBTITLE_WIDTHS = ["w-1/4", "w-1/3", "w-1/5", "w-2/5", "w-[30%]"];
const LINE_WIDTHS = ["w-full", "w-11/12", "w-4/5", "w-full", "w-3/5"];

/** Lines of body text; the last one is shorter. */
export function SkeletonText({
  lines = 3,
  className,
}: {
  lines?: number;
  className?: string;
}) {
  return (
    <span className={cx("flex flex-col gap-2", className)}>
      {Array.from({ length: lines }, (_, line) => (
        <Skeleton
          key={line}
          className={cx(
            "h-4",
            line === lines - 1 && lines > 1
              ? "w-2/3"
              : LINE_WIDTHS[line % LINE_WIDTHS.length],
          )}
        />
      ))}
    </span>
  );
}

export interface SkeletonListProps {
  /** Number of rows. */
  rows?: number;
  /** A header line above the group. */
  header?: boolean;
  /** A leading line icon per row. */
  icon?: boolean;
  /** A second line per row. */
  subtitle?: boolean;
  /** A trailing value per row. */
  value?: boolean;
}

/** The shape of a `Section` of rows. Put it inside a `SkeletonRegion`. */
export function SkeletonList({
  rows = 5,
  header = false,
  icon = false,
  subtitle = false,
  value = false,
}: SkeletonListProps) {
  return (
    <div className="flex flex-col">
      {header ? <Skeleton className="mb-3 ml-1 h-3.5 w-24" /> : null}
      <ul className="border-y border-line [&>li~li]:border-t [&>li~li]:border-line">
        {Array.from({ length: rows }, (_, row) => (
          <li key={row} className="flex items-center">
            {icon ? (
              <Skeleton className="ml-2 size-[22px] shrink-0 rounded-full" />
            ) : null}
            <span
              className={cx(
                "flex min-w-0 flex-1 items-center gap-3 py-2.5 pr-2",
                icon ? "ml-3" : "ml-2",
                subtitle ? "min-h-row-two-line" : "min-h-row",
              )}
            >
              <span className="flex flex-1 flex-col gap-2">
                <Skeleton
                  className={cx("h-4", TITLE_WIDTHS[row % TITLE_WIDTHS.length])}
                />
                {subtitle ? (
                  <Skeleton
                    className={cx("h-3", SUBTITLE_WIDTHS[row % SUBTITLE_WIDTHS.length])}
                  />
                ) : null}
              </span>
              {value ? <Skeleton className="h-4 w-14" /> : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The header of a page whose title is not known yet (a person, a module):
 * the same box as `NavBar`. Pages with a static title render the real `NavBar`.
 */
export function SkeletonTitle({
  back = false,
  subtitle = false,
}: {
  back?: boolean;
  /** One quiet line under the title, or two (a person: details, then the status). */
  subtitle?: boolean | 2;
}) {
  return (
    <div className="flex w-full flex-col gap-2 px-gutter pt-3 pb-5 md:px-gutter-desktop md:pt-8">
      {back ? (
        <div className="-ml-3 flex min-h-bar-button items-center px-3">
          <Skeleton className="h-4 w-36" />
        </div>
      ) : null}
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex h-10 items-center md:h-11">
          <Skeleton className="h-8 w-56 rounded-lg" />
        </div>
        {subtitle ? (
          <span className="flex h-[21px] items-center">
            <Skeleton className="h-4 w-40" />
          </span>
        ) : null}
        {subtitle === 2 ? (
          <span className="mt-0.5 flex h-[21px] items-center">
            <Skeleton className="h-4 w-52" />
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** A page action in the title row (an "Uitnodigen" button): its box, nothing inside. */
export function SkeletonAction({ className }: SkeletonProps) {
  // A caller-set width replaces the default one (no two `w-*` classes fight).
  const width = /(^|\s)(\w+:)?w-/.test(className ?? "") ? "" : "w-36";
  return <Skeleton className={cx("h-bar-button rounded-control", width, className)} />;
}

/** A card surface with placeholder content in it; `soft` is the panel's paper tone. */
export function SkeletonCard({
  children,
  className,
  surface = "card",
}: {
  children: ReactNode;
  className?: string;
  surface?: "card" | "soft";
}) {
  return (
    <div
      className={cx(
        "flex flex-col gap-3 rounded-card p-4",
        surface === "card" ? "bg-card shadow-card" : "bg-paper",
        className,
      )}
    >
      {children}
    </div>
  );
}

export interface SkeletonToolbarProps {
  /** The search field (default on). */
  search?: boolean;
  /** Selects next to the search (the primary filter). */
  selects?: number;
  /** The "Filters" button. */
  filters?: boolean;
  /** The result count line. */
  count?: boolean;
  /** A sort select next to the count, below 1024px only (`sort.mobileOnly`). */
  sort?: boolean;
}

/** The first row of `ListToolbar` with the same fields and height, and the count line. */
export function SkeletonToolbar({
  search = true,
  selects = 1,
  filters = true,
  count = true,
  sort = false,
}: SkeletonToolbarProps) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-end">
        {search ? (
          <span
            className={cx(
              FIELD,
              "block w-full md:w-auto md:max-w-md md:min-w-56 md:flex-1",
            )}
          />
        ) : null}
        <div className="flex items-end gap-3 md:contents">
          {Array.from({ length: selects }, (_, select) => (
            <span key={select} className={cx(FIELD, "block", TOOLBAR_SELECT_WIDTH)} />
          ))}
          {filters ? (
            <span className={cx(FIELD, "flex shrink-0 items-center gap-2 px-4")}>
              <Skeleton className="size-5" />
              <Skeleton className="h-4 w-14" />
            </span>
          ) : null}
        </div>
      </div>
      {count ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="flex h-[22px] items-center">
            <Skeleton className="h-4 w-28" />
          </span>
          {sort ? (
            <span className={cx(FIELD, "block w-full md:w-60 lg:hidden")} />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export interface SkeletonColumn {
  /** The real column label (static copy); leave out for an actions column. */
  header?: string;
  /** The label is a sort button in the real table: same 48px header height. */
  sortable?: boolean;
  /** Visibility classes of the real column (`hidden @3xl:table-cell`). */
  className?: string | undefined;
  align?: "left" | "right";
  /** Width of the placeholder, e.g. "w-32". */
  width?: string;
  /** A second, shorter line (name over detail). */
  twoLines?: boolean;
  /** A chip (status, statute) instead of text. */
  chip?: boolean;
  /** No placeholder in the body cells (an actions column keeps only its box). */
  empty?: boolean;
}

/**
 * A real table card with the real column headers and placeholder rows. Cells
 * are 48px of content like a name link, so rows have the final row height.
 */
export function SkeletonTable({
  label,
  columns,
  rows = 8,
  className,
  fixed = false,
}: {
  label: string;
  columns: readonly SkeletonColumn[];
  rows?: number;
  className?: string;
  /** The real table is `table-fixed`: the columns carry their widths. */
  fixed?: boolean;
}) {
  return (
    <DataTable label={label} fixed={fixed} {...(className ? { className } : {})}>
      <DataHead>
        {columns.map((column, index) => (
          <Th key={index} align={column.align ?? "left"} className={column.className}>
            {column.sortable ? (
              <span className="flex min-h-touch-target items-center">
                {column.header}
              </span>
            ) : (
              column.header
            )}
          </Th>
        ))}
      </DataHead>
      <tbody>
        {Array.from({ length: rows }, (_, row) => (
          <Tr key={row}>
            {columns.map((column, index) => (
              <Td
                key={index}
                align={column.align ?? "left"}
                {...(column.className ? { className: column.className } : {})}
              >
                <span
                  className={cx(
                    "flex min-h-touch-target flex-col justify-center gap-1.5",
                    column.align === "right" && "items-end",
                  )}
                >
                  {column.empty ? null : (
                    <Skeleton
                      className={cx(
                        column.chip ? "h-6 rounded-control" : "h-4",
                        column.width ??
                          (column.chip
                            ? "w-20"
                            : TITLE_WIDTHS[(row + index) % TITLE_WIDTHS.length]),
                      )}
                    />
                  )}
                  {column.twoLines ? (
                    <Skeleton
                      className={cx(
                        "h-3",
                        SUBTITLE_WIDTHS[row % SUBTITLE_WIDTHS.length],
                      )}
                    />
                  ) : null}
                </span>
              </Td>
            ))}
          </Tr>
        ))}
      </tbody>
    </DataTable>
  );
}

/** A segmented control ("Actief / Uitgenodigd"): its real soft strip with a neutral thumb. */
// From 768px as wide as its words (`SegmentedControl` `fit`): about 280px for two.
export function SkeletonSegments({ className }: SkeletonProps) {
  return (
    <span
      className={cx(
        "flex min-h-control rounded-[14px] bg-toggle p-1 md:w-72",
        className,
      )}
    >
      <Skeleton className="w-1/2 rounded-[10px]" />
    </span>
  );
}

/** The four status blocks above the Vandaag timeline (neutral: no status colour). */
export function SkeletonStatBlocks() {
  return (
    <div className="grid grid-cols-2 gap-3 @xl:grid-cols-4">
      {[0, 1, 2, 3].map((block) => (
        <Skeleton key={block} className="h-16 rounded-card" />
      ))}
    </div>
  );
}

// Bars suggest "a day's track", never a real shift.
const TRACK_BARS = [
  "ml-[10%] w-[30%]",
  "ml-[14%] w-[22%]",
  "ml-[20%] w-[18%]",
  "ml-[8%] w-[34%]",
  "ml-[44%] w-[40%]",
  "ml-[12%] w-[26%]",
  "ml-[30%] w-[24%]",
  "ml-[16%] w-[30%]",
];

/**
 * The Vandaag day timeline: the card with its real heading and an axis from
 * 768px (container `@xl`), grouped person cards with a mini bar below that.
 * Needs an `@container` ancestor.
 */
export function SkeletonTimeline({
  title,
  rows = 8,
}: {
  /** The real timeline heading. */
  title: string;
  rows?: number;
}) {
  return (
    <>
      <section className="hidden rounded-card bg-card p-5 shadow-card @xl:block">
        <header className="flex flex-wrap items-baseline justify-between gap-x-4">
          <h2 className="text-section">{title}</h2>
          <Skeleton className="h-4 w-28" />
        </header>
        <div className={cx("mt-2 grid gap-x-4 px-3.5 pb-1", DAY_COLUMNS)}>
          <span />
          <span className="flex h-8 items-end">
            <Skeleton className="h-3 w-full" />
          </span>
          <span />
        </div>
        <ul>
          {Array.from({ length: rows }, (_, row) => (
            <li key={row} className="group/row">
              <span
                className={cx(
                  "grid min-h-16 w-full items-center gap-x-4 rounded-card border-2 border-transparent px-3 py-2.5 group-not-first/row:border-t-line",
                  DAY_COLUMNS,
                )}
              >
                <Skeleton
                  className={cx("h-4", TITLE_WIDTHS[row % TITLE_WIDTHS.length])}
                />
                <span className="block h-6 rounded-md bg-track">
                  <Skeleton
                    className={cx(
                      "h-full rounded-[inherit]",
                      TRACK_BARS[row % TRACK_BARS.length],
                    )}
                  />
                </span>
                <span className="flex flex-col items-end gap-1.5">
                  <Skeleton className="h-4 w-14" />
                  <Skeleton className="h-3 w-24" />
                </span>
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section className="flex flex-col gap-5 @xl:hidden">
        {[0, 1].map((group) => (
          <div key={group} className="flex flex-col gap-2">
            <Skeleton className="h-6 w-32 rounded-control" />
            <ul className="flex flex-col gap-2">
              {Array.from({ length: group === 0 ? 3 : 2 }, (_, row) => (
                <li
                  key={row}
                  className="flex min-h-touch-target w-full flex-col gap-2 rounded-card border-2 border-transparent bg-card px-4 py-3 shadow-card"
                >
                  <span className="flex items-baseline justify-between gap-x-3">
                    <Skeleton
                      className={cx(
                        "h-4",
                        TITLE_WIDTHS[(row + group) % TITLE_WIDTHS.length],
                      )}
                    />
                    <Skeleton className="h-3.5 w-24" />
                  </span>
                  <span className="block h-2 rounded-full bg-track">
                    <Skeleton
                      className={cx(
                        "h-full rounded-[inherit]",
                        TRACK_BARS[(row + group * 3) % TRACK_BARS.length],
                      )}
                    />
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
    </>
  );
}

/**
 * The docked detail column's content: soft cards, with a placeholder for the
 * heading where the real one is not known yet. Used inside
 * `SkeletonRequestsPanel` and as the fallback of the streamed requests.
 */
export function SkeletonPanel({
  cards = 2,
  heading = false,
}: {
  cards?: number;
  heading?: boolean;
}) {
  return (
    <div className="flex flex-col gap-4">
      {heading ? (
        <span className="flex h-[41px] items-center">
          <Skeleton className="h-5 w-28" />
        </span>
      ) : null}
      <div className="flex flex-col gap-4">
        {Array.from({ length: cards }, (_, card) => (
          <SkeletonCard key={card} surface="soft">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-3.5 w-1/2" />
            <div className="grid grid-cols-2 gap-2">
              <Skeleton className="h-16 rounded-control" />
              <Skeleton className="h-16 rounded-control" />
            </div>
            <Skeleton className="h-touch-target w-full rounded-control" />
          </SkeletonCard>
        ))}
      </div>
    </div>
  );
}

/** Label and field pairs like `Field` with a `TextInput`, and an optional submit. */
export function SkeletonForm({
  fields = 3,
  submit = true,
  className,
}: {
  fields?: number;
  submit?: boolean;
  className?: string;
}) {
  return (
    <div className={cx("flex flex-col gap-6", className)}>
      {Array.from({ length: fields }, (_, field) => (
        <div key={field} className="flex flex-col gap-2">
          <span className="flex h-[25px] items-center">
            <Skeleton className="h-4 w-32" />
          </span>
          <span className="block min-h-row w-full rounded-control border border-field bg-card" />
        </div>
      ))}
      {submit ? <Skeleton className="h-control w-40 rounded-control" /> : null}
    </div>
  );
}

/** Week and Uren: the two week buttons (only arrows on phones) and the dates. */
export function SkeletonWeekPager() {
  return (
    <div className="flex items-center gap-4">
      <div className="flex gap-2">
        <Skeleton className="h-touch-target w-touch-target rounded-control sm:w-36" />
        <Skeleton className="h-touch-target w-touch-target rounded-control sm:w-42" />
      </div>
      <Skeleton className="h-5 w-28" />
    </div>
  );
}
