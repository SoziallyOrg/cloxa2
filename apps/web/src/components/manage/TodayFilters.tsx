"use client";

import { Check } from "lucide-react";

import { t } from "@cloxa/i18n";

import { todayCountsOrder } from "@/lib/manage/today-board";

import { cx } from "../ui/cx";
import { useListNav } from "../ui/ListToolbar";
import { STAT_BLOCK_CLASS, STAT_TONES } from "../ui/StatBlock";

export interface TodayFiltersProps {
  counts: {
    readonly working: number;
    readonly onBreak: number;
    readonly idle: number;
    readonly attention: number;
  };
}

/**
 * The four status numbers as filter buttons ("4 aan het werk"): press one to
 * show only those people, press it again to see everybody. The state is
 * `?toon=` in the URL. Aandacht is a flag on top of the other three, so its
 * number and its list are the same people.
 */
export function TodayFilters({ counts }: TodayFiltersProps) {
  const { values, navigate } = useListNav();
  const current = values.toon ?? null;
  const items = todayCountsOrder(counts).map((item) => ({
    ...item,
    label: t(item.labelKey),
  }));

  return (
    <div
      role="group"
      aria-label={t("manageToday.statusFilterLabel")}
      className="grid grid-cols-2 gap-3 @xl:grid-cols-4"
    >
      {items.map((item) => {
        const pressed = current === item.filter;
        return (
          <button
            key={item.filter}
            type="button"
            aria-pressed={pressed}
            onClick={() => navigate({ toon: pressed ? null : item.filter })}
            className={cx(
              STAT_BLOCK_CLASS,
              STAT_TONES[item.tone],
              "focus-ring relative cursor-pointer text-left pressable",
              // A shade under the mouse, never see-through.
              item.tone === "forest" ? "hover:bg-forest-deep" : "hover:brightness-95",
              pressed && "ring-[3px] ring-ink ring-offset-2 ring-offset-paper",
            )}
          >
            <span className="text-number">{item.value}</span>
            <span className="text-callout font-semibold break-words">{item.label}</span>
            {pressed ? (
              <Check
                aria-hidden="true"
                className="absolute top-2.5 right-3 size-5"
                strokeWidth={3}
              />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
