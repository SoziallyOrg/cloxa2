import { cx } from "./cx";
import { countLabel } from "./count-label";

/**
 * The lime number. `on-icon` sits on the corner of a navigation icon, inside its
 * tile, and stays small at any count; `beside` follows a word. Visual only on an
 * icon: the link's own label says the full number.
 */
export function CountBadge({
  count,
  place = "beside",
  className,
}: {
  count: number;
  place?: "beside" | "on-icon";
  className?: string;
}) {
  return (
    <span
      aria-hidden={place === "on-icon" || undefined}
      className={cx(
        "flex shrink-0 items-center justify-center rounded-full bg-lime text-forest-deep tabular-nums",
        place === "on-icon"
          ? "absolute -top-1 left-3.5 h-4 min-w-4 px-[3px] text-caption-2"
          : "min-w-6 px-1.5 text-caption",
        className,
      )}
    >
      {countLabel(count)}
    </span>
  );
}
