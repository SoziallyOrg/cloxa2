import Link from "next/link";
import type { Route } from "next";
import type { LucideIcon } from "lucide-react";

import { cx } from "./cx";

export interface NavItem {
  key: string;
  label: string;
  href: string;
  current: boolean;
  /** A Lucide icon, always shown with the label. */
  icon: LucideIcon;
  /** A count badge (tab bar) or right-aligned count (sidebar). Visual only: see `accessibleLabel`. */
  count?: number;
  /** A small dot for "something new" (no number). Visual only: see `accessibleLabel`. */
  dot?: boolean;
  /** What screen readers hear instead of `label`, e.g. "Vragen, 1 vraag wacht". Starts with `label`. */
  accessibleLabel?: string;
}

export interface TabBarProps {
  /** 3–5 destinations, each an icon plus a label, never a menu. */
  items: readonly NavItem[];
  label: string;
}

/**
 * The phone tab bar: a solid white bar with a hairline on top. The active
 * item is a forest rounded tile with white text; icon and word always
 * together. Place it fixed at the bottom (see `SidebarLayout`).
 */
export function TabBar({ items, label }: TabBarProps) {
  // Five tabs share 320px: about 61px each, so the word gets 14px type and no
  // side padding ("Vandaag" is about 55px) instead of being cut short.
  const compact = items.length >= 5;
  return (
    <nav
      aria-label={label}
      className="border-t border-line bg-card pb-[env(safe-area-inset-bottom)]"
    >
      <ul
        className={cx(
          "mx-auto flex h-tab-bar max-w-readable items-stretch py-2",
          compact ? "gap-0.5 px-1" : "gap-1 px-2",
        )}
      >
        {items
          .slice(0, 5)
          .map(
            ({
              key,
              label: itemLabel,
              href,
              current,
              icon: Icon,
              count,
              dot,
              accessibleLabel,
            }) => (
              <li key={key} className="min-w-0 flex-1">
                <Link
                  href={href as Route}
                  aria-current={current ? "page" : undefined}
                  aria-label={accessibleLabel}
                  className={cx(
                    "focus-ring flex h-full flex-col items-center justify-center gap-0.5 rounded-control pressable",
                    current
                      ? "on-forest bg-forest text-white"
                      : "text-ink-2 hover:bg-fill",
                  )}
                >
                  <span className="relative">
                    <Icon aria-hidden="true" className="size-6" strokeWidth={1.75} />
                    {count !== undefined && count > 0 ? (
                      <span
                        aria-hidden="true"
                        className="absolute -top-1 left-4 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-lime px-1 text-caption-2 text-forest-deep"
                      >
                        {count}
                      </span>
                    ) : dot ? (
                      <span
                        aria-hidden="true"
                        className="absolute -top-0.5 left-5 size-3 rounded-full border-2 border-card bg-lime"
                      />
                    ) : null}
                  </span>
                  <span
                    className={cx(
                      "max-w-full font-bold",
                      compact
                        ? "text-[14px] leading-[18px] tracking-tight"
                        : "truncate px-1 text-subhead",
                    )}
                  >
                    {itemLabel}
                  </span>
                </Link>
              </li>
            ),
          )}
      </ul>
    </nav>
  );
}
