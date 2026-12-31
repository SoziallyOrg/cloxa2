"use client";

import { useRef, useState, type KeyboardEvent } from "react";

import { cx } from "./cx";
import { tap } from "./haptics";

export interface SegmentOption<V extends string> {
  value: V;
  label: string;
}

export interface SegmentedControlProps<V extends string> {
  /** The accessible name of the group, e.g. "Periode". */
  label: string;
  /** 2–5 short options. */
  options: readonly SegmentOption<V>[];
  value?: V;
  defaultValue?: V;
  onValueChange?: (value: V) => void;
  /** Form field name: the chosen value is posted with the form. */
  name?: string;
  /** From 768px only as wide as its words, instead of the full width. */
  fit?: boolean;
}

// Literal class names, so Tailwind finds them: one column per option.
const COLUMNS = ["", "", "grid-cols-2", "grid-cols-3", "grid-cols-4", "grid-cols-5"];

/**
 * The toggle: a soft container; the chosen segment turns forest with white
 * text at once (nothing slides). Radio-group semantics: one tab stop, arrow keys move the choice, Home and End jump to
 * the ends.
 */
export function SegmentedControl<V extends string>({
  label,
  options,
  value,
  defaultValue,
  onValueChange,
  name,
  fit = false,
}: SegmentedControlProps<V>) {
  const [internal, setInternal] = useState<V | undefined>(
    defaultValue ?? options[0]?.value,
  );
  const selected = value ?? internal;
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const count = Math.min(Math.max(options.length, 2), 5);
  const index = Math.max(
    0,
    options.findIndex((option) => option.value === selected),
  );

  const choose = (next: number, focus: boolean) => {
    const option = options[next];
    if (!option) return;
    if (focus) refs.current[next]?.focus();
    if (option.value === selected) return;
    if (value === undefined) setInternal(option.value);
    tap();
    onValueChange?.(option.value);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const last = options.length - 1;
    const moves: Record<string, number> = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowDown: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      ArrowUp: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    };
    const next = moves[event.key];
    if (next === undefined) return;
    event.preventDefault();
    choose(next, true);
  };

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cx(
        "grid min-h-control gap-1 rounded-[14px] bg-toggle p-1",
        COLUMNS[count],
        fit && "md:w-fit",
      )}
    >
      {options.map((option, position) => {
        const checked = position === index;
        return (
          <button
            key={option.value}
            ref={(element) => {
              refs.current[position] = element;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            onClick={() => choose(position, false)}
            onKeyDown={onKeyDown}
            className={cx(
              "focus-ring min-w-0 rounded-[10px] px-1 py-1.5 text-center text-footnote leading-tight min-[400px]:px-2 min-[400px]:text-subhead min-[30rem]:whitespace-nowrap",
              fit && "md:px-6",
              checked
                ? "on-forest bg-forest font-bold text-white"
                : "font-semibold text-ink-2 pressable hover:text-ink",
            )}
          >
            {option.label}
          </button>
        );
      })}
      {name && selected !== undefined ? (
        <input type="hidden" name={name} value={selected} />
      ) : null}
    </div>
  );
}
