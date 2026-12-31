import { colors } from "@cloxa/ui-tokens";

import { cx } from "./cx";

export interface ActivityIndicatorProps {
  /** `sm` (20px) inside buttons, `md` (28px) on its own. */
  size?: "sm" | "md";
  /** `on-forest`: a lime dot, for forest buttons. Otherwise a forest dot. */
  tone?: "on-forest" | "on-light";
  /**
   * Status text next to it ("Bezig met laden"). Give it wherever the
   * indicator sits alone; inside a button the label is already there.
   */
  label?: string;
  className?: string;
}

const c = colors.light;

/**
 * Cloxa's loading mark: the logo's open ring with its dot, turning slowly.
 * With reduced motion it stays still (global rule in `globals.css`). Without
 * `label` it is decorative: pair it with visible or sr-only text.
 */
export function ActivityIndicator({
  size = "md",
  tone = "on-light",
  label,
  className,
}: ActivityIndicatorProps) {
  const mark = (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      className={cx(
        "shrink-0 animate-activity",
        size === "sm" ? "size-5" : "size-7",
        label ? undefined : className,
      )}
    >
      {/* An open ring (270 degrees), the gap to the right, like the "c". */}
      <circle
        cx="12"
        cy="12"
        r="9"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.4"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray="42.4 14.1"
        transform="rotate(45 12 12)"
      />
      <circle
        cx="18.36"
        cy="5.64"
        r="2.6"
        fill={tone === "on-forest" ? c.lime : c.forest}
      />
    </svg>
  );
  if (!label) return mark;
  return (
    <span role="status" className={cx("inline-flex items-center gap-3", className)}>
      {mark}
      <span>{label}</span>
    </span>
  );
}
