import Link from "next/link";

import { t } from "@cloxa/i18n";

import { cx } from "../ui/cx";

const TABS = [
  { key: "uren", href: "/manage/meer/exports", label: "exports.tabHours" },
  {
    key: "rooster",
    href: "/manage/meer/exports/rooster",
    label: "exports.tabSchedule",
  },
] as const;

/** Exports has two halves, each a page of its own: the worked hours and the schedule. */
export function ExportTabs({ current }: { current: "uren" | "rooster" }) {
  return (
    <nav
      aria-label={t("exports.tabsLabel")}
      className="grid w-full max-w-sm grid-cols-2 gap-1 rounded-[14px] bg-toggle p-1"
    >
      {TABS.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          aria-current={tab.key === current ? "page" : undefined}
          className={cx(
            "focus-ring flex min-h-touch-target items-center justify-center rounded-[10px] px-4 text-callout pressable",
            tab.key === current
              ? "bg-forest font-bold text-white"
              : "font-semibold text-ink-2 hover:text-ink",
          )}
        >
          {t(tab.label)}
        </Link>
      ))}
    </nav>
  );
}
