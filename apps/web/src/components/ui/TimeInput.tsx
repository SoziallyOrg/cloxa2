"use client";

import { useState } from "react";
import { Clock } from "lucide-react";

import { t } from "@cloxa/i18n";

import { cx } from "./cx";
import { FIELD_BOX } from "./field-styles";
import { Popover, usePopoverClose } from "./Popover";
import {
  finishTyping,
  formatTyping,
  parseTime,
  stepTime,
  withPart,
} from "./time-input";

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const MINUTES = Array.from({ length: 12 }, (_, step) => step * 5);

export interface TimeInputProps {
  id?: string;
  /** `HH:mm`, or empty. */
  value: string;
  /** `HH:mm`, or empty while what is typed is no time yet. */
  onChange: (value: string) => void;
  "aria-label"?: string;
  "aria-describedby"?: string | undefined;
  className?: string;
}

/**
 * A time, always in 24 hours: the browser's own field follows the language of the
 * computer and then shows AM and PM. Type it ("830" is enough) or open the small panel
 * and pick the hour and the minutes; any minute can be typed, the panel has every five.
 */
export function TimeInput({ id, value, onChange, className, ...aria }: TimeInputProps) {
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  const [left, setLeft] = useState(false);
  // Changed from outside (another day, the panel): follow it. Not after our own typing,
  // where "8:30" already means "08:30".
  if (value !== seen) {
    setSeen(value);
    if ((parseTime(text) ?? "") !== value) setText(value);
  }

  function type(next: string) {
    setText(next);
    const time = parseTime(next) ?? "";
    setSeen(time);
    if (time !== value) onChange(time);
  }

  return (
    <span
      className={cx(
        FIELD_BOX,
        "inline-flex w-36 items-stretch overflow-visible",
        className,
      )}
    >
      <input
        {...aria}
        id={id}
        data-time=""
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder={t("ui.timePlaceholder")}
        value={text}
        aria-invalid={(left && text !== "" && parseTime(text) === null) || undefined}
        onFocus={() => setLeft(false)}
        onChange={(event) => type(formatTyping(event.target.value))}
        onBlur={() => {
          setLeft(true);
          type(finishTyping(text));
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
          event.preventDefault();
          type(stepTime(text, event.key === "ArrowUp" ? 1 : -1));
        }}
        className="w-full min-w-0 flex-1 rounded-l-control bg-transparent pl-4 text-headline text-ink tabular-nums outline-none placeholder:font-normal placeholder:text-ink-3 aria-invalid:text-danger"
      />
      <Popover
        trigger={
          <Clock aria-hidden="true" className="size-5 text-ink-2" strokeWidth={2} />
        }
        triggerClassName="focus-ring flex w-12 shrink-0 items-center justify-center rounded-control pressable hover:bg-fill"
        triggerLabel={t("ui.timeOpen")}
        label={t("ui.timePanel")}
        align="end"
        className="p-3!"
      >
        <TimePanel value={parseTime(text) ?? ""} onPick={type} />
      </Popover>
    </span>
  );
}

function TimePanel({
  value,
  onPick,
}: {
  value: string;
  onPick: (value: string) => void;
}) {
  const close = usePopoverClose();
  const [hours, minutes] = value === "" ? [null, null] : value.split(":").map(Number);
  return (
    <div className="flex flex-col gap-3">
      <Choices
        label={t("ui.timeHours")}
        options={HOURS}
        chosen={hours ?? null}
        onPick={(hour) => onPick(withPart(value, { hours: hour }))}
      />
      <Choices
        label={t("ui.timeMinutes")}
        options={MINUTES}
        chosen={minutes ?? null}
        onPick={(minute) => {
          onPick(withPart(value, { minutes: minute }));
          close();
        }}
      />
    </div>
  );
}

function Choices({
  label,
  options,
  chosen,
  onPick,
}: {
  label: string;
  options: readonly number[];
  chosen: number | null;
  onPick: (value: number) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1">
      <p aria-hidden="true" className="text-caption font-semibold text-ink-2">
        {label}
      </p>
      <div className="grid grid-cols-6 gap-1">
        {options.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={option === chosen}
            onClick={() => onPick(option)}
            className={cx(
              "focus-ring flex size-11 items-center justify-center rounded-[10px] text-callout tabular-nums pressable",
              option === chosen
                ? "bg-forest font-bold text-white"
                : "text-ink hover:bg-fill",
            )}
          >
            {String(option).padStart(2, "0")}
          </button>
        ))}
      </div>
    </div>
  );
}
