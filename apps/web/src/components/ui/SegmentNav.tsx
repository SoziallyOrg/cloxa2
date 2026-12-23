"use client";

import type { Route } from "next";
import { useRouter } from "next/navigation";
import { useOptimistic, useTransition, type ReactNode } from "react";

import { busyClass } from "./busy";
import { cx } from "./cx";
import { SegmentedControl } from "./SegmentedControl";

export interface SegmentNavOption<V extends string> {
  value: V;
  label: string;
  /** Where this segment lives: segments are URLs, so reloads and links keep them. */
  href: string;
}

export interface SegmentNavProps<V extends string> {
  label: string;
  options: readonly SegmentNavOption<V>[];
  value: V;
  /** The page below the segments: it dims while the next segment loads. */
  children: ReactNode;
}

/**
 * A segmented control whose segments are pages ("Open / Behandeld"), with the
 * page they switch. The chosen segment turns at once; the list follows when
 * the server has answered, and is dimmed until then.
 */
export function SegmentNav<V extends string>({
  label,
  options,
  value,
  children,
}: SegmentNavProps<V>) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [shown, show] = useOptimistic(value);

  return (
    <>
      <SegmentedControl
        label={label}
        options={options}
        value={shown}
        fit
        onValueChange={(next) => {
          const option = options.find((candidate) => candidate.value === next);
          if (!option) return;
          startTransition(() => {
            show(next);
            router.replace(option.href as Route, { scroll: false });
          });
        }}
      />
      <div
        aria-busy={pending}
        className={cx("flex flex-col gap-5", busyClass(pending))}
      >
        {children}
      </div>
    </>
  );
}
