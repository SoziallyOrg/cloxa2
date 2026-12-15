import Link from "next/link";
import type { Route } from "next";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cx } from "./cx";

export interface TaskSectionProps {
  /** The section's heading (an `h2`). */
  heading: string;
  children: ReactNode;
  className?: string;
}

/**
 * A directory section: a heading and its task cards, one column on a phone,
 * two from `md`. For screens that point to other screens (Meer, Instellingen).
 */
export function TaskSection({ heading, children, className }: TaskSectionProps) {
  return (
    <section className={cx("flex flex-col gap-3", className)}>
      <h2 className="text-headline">{heading}</h2>
      <div className="grid gap-3 md:grid-cols-2">{children}</div>
    </section>
  );
}

export interface TaskCardProps {
  href: string;
  icon: LucideIcon;
  title: string;
  /** One short line on what is behind it. */
  description?: string | undefined;
}

/**
 * A task as a card: icon, title and one short line. The whole card is the
 * link; it navigates, so it needs no chevron.
 */
export function TaskCard({ href, icon: Icon, title, description }: TaskCardProps) {
  return (
    <Link
      href={href as Route}
      className="focus-ring flex min-h-[4.5rem] items-start gap-4 rounded-card bg-card p-4 shadow-card transition-colors duration-(--duration-feedback) active:bg-pressed"
    >
      <span
        aria-hidden="true"
        className="flex size-11 shrink-0 items-center justify-center rounded-control bg-fill text-forest"
      >
        <Icon className="size-6" strokeWidth={1.75} />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-body font-bold break-words">{title}</span>
        {description ? (
          <span className="text-subhead break-words text-ink-2">{description}</span>
        ) : null}
      </span>
    </Link>
  );
}
