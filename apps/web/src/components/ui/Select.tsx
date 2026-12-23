import { ChevronDown } from "lucide-react";
import type { SelectHTMLAttributes } from "react";

import { cx } from "./cx";
import { FIELD } from "./field-styles";
import { inputClassName } from "./TextInput";

export interface SelectProps extends Omit<
  SelectHTMLAttributes<HTMLSelectElement>,
  "className" | "size" | "multiple"
> {
  /** `field`: in a form, 56px like `TextInput`. `toolbar`: 48px, next to filters and page actions. */
  variant?: "field" | "toolbar";
  /** The box's place and width ("w-full md:w-60"); a field fills its column by default. */
  className?: string;
}

/**
 * The one select box: a visible field with our own arrow, the same in every
 * browser. It stays a native `<select>` (labels, keyboard, forms, the phone's
 * own picker); with a mouse its list looks like our popovers (`.select-box` in
 * the tokens). The box never takes the width of its longest option, so give a
 * toolbar select a width: a long choice ends in an ellipsis.
 */
export function Select({
  variant = "field",
  className,
  children,
  ...props
}: SelectProps) {
  return (
    <span className={cx("relative flex min-w-0", className)}>
      <select
        {...props}
        className={cx(
          variant === "field"
            ? cx(inputClassName, "select-box-field pr-12")
            : cx(FIELD, "pr-10 pl-3.5"),
          "select-box w-full min-w-0 cursor-pointer appearance-none truncate transition-colors duration-(--duration-feedback) hover:border-ink-2 disabled:cursor-not-allowed disabled:opacity-60",
        )}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className={cx(
          "pointer-events-none absolute top-1/2 size-5 -translate-y-1/2 text-ink-2",
          variant === "field" ? "right-4" : "right-3",
        )}
        strokeWidth={2}
      />
    </span>
  );
}
