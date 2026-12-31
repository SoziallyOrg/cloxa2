import type { ReactNode } from "react";

import { cx } from "./cx";

export interface DataTableProps {
  /** The accessible name of the table. */
  label: string;
  children: ReactNode;
  className?: string;
  /** Columns have the widths their headers set (`table-fixed`), long text must clamp. */
  fixed?: boolean;
}

/**
 * A real table for desktop: a white card, quiet header row, hairlines between
 * rows. It scrolls sideways inside its card instead of breaking the page.
 */
export function DataTable({
  label,
  children,
  className,
  fixed = false,
}: DataTableProps) {
  return (
    <div className={cx("overflow-x-auto rounded-card bg-card shadow-card", className)}>
      <table
        aria-label={label}
        className={cx("w-full border-collapse text-left", fixed && "table-fixed")}
      >
        {children}
      </table>
    </div>
  );
}

export function DataHead({ children }: { children: ReactNode }) {
  return (
    <thead>
      <tr className="border-b border-line">{children}</tr>
    </thead>
  );
}

export function Th({
  children,
  align = "left",
  className,
  sort,
}: {
  children: ReactNode;
  align?: "left" | "right";
  className?: string | undefined;
  /** Sortable column (its content is a button): which way it sorts now. */
  sort?: "ascending" | "descending" | "none";
}) {
  return (
    <th
      scope="col"
      aria-sort={sort}
      className={cx(
        "px-4 py-3 text-caption whitespace-nowrap text-ink-2",
        align === "right" ? "text-right" : "text-left",
        className,
      )}
    >
      {children}
    </th>
  );
}

export interface TrProps {
  children: ReactNode;
  /** The row is the current selection (soft green fill). */
  selected?: boolean;
  /** Mouse convenience only: the keyboard path is a button inside the row. */
  onSelect?: () => void;
}

const INTERACTIVE =
  "a[href], button, input, select, textarea, label, summary, [role='button'], [role='link'], [role='checkbox'], [role='switch']";

/**
 * Whether a click came from a control inside the row (a link, a button, a
 * field). Those do their own job and must not also select the row.
 */
export function isRowControl(
  target: EventTarget | null,
  row: { contains(node: unknown): boolean },
): boolean {
  const closest = (target as { closest?: (selector: string) => unknown } | null)
    ?.closest;
  if (typeof closest !== "function") return false;
  const control = closest.call(target, INTERACTIVE);
  return control !== null && control !== undefined && row.contains(control);
}

export function Tr({ children, selected = false, onSelect }: TrProps) {
  return (
    <tr
      data-selected={selected || undefined}
      onClick={
        onSelect
          ? (event) => {
              // An alert that a button in the row opened stands elsewhere in the page.
              if (!event.currentTarget.contains(event.target as Node)) return;
              if (isRowControl(event.target, event.currentTarget)) return;
              // The second click of a double click would close what the first opened.
              if (event.detail > 1) return;
              onSelect();
            }
          : undefined
      }
      className={cx(
        "border-t border-line transition-colors duration-(--duration-feedback) first:border-t-0",
        selected && "bg-working-tint",
        onSelect && "cursor-pointer",
        onSelect && !selected && "hover:bg-fill",
      )}
    >
      {children}
    </tr>
  );
}

export function Td({
  children,
  align = "left",
  className,
  title,
}: {
  children: ReactNode;
  align?: "left" | "right";
  className?: string;
  /** The full text of a cell that clamps or truncates. */
  title?: string | undefined;
}) {
  return (
    <td
      title={title}
      className={cx(
        "min-h-14 px-4 py-3 align-middle text-callout",
        align === "right" && "text-right",
        className,
      )}
    >
      {children}
    </td>
  );
}

/** Statuut, module and status labels in tables: an outlined word, never colour alone. */
export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "forest" | "break" | "danger";
}) {
  return (
    <span
      className={cx(
        "inline-flex items-center rounded-control px-2.5 py-0.5 text-caption whitespace-nowrap",
        tone === "neutral" && "bg-fill text-ink",
        tone === "forest" && "bg-working-tint text-forest",
        tone === "break" && "bg-break-tint text-break-ink",
        tone === "danger" && "bg-danger-tint text-danger-tint-ink",
      )}
    >
      {children}
    </span>
  );
}
