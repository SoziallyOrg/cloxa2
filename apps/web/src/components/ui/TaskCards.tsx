import Link from "next/link";
import type { Route } from "next";
import type { LucideIcon } from "lucide-react";
import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";

import { t } from "@cloxa/i18n";

import { cx } from "./cx";

export interface TaskSectionProps {
  /** The section's heading (an `h2`). */
  heading: string;
  children: ReactNode;
  className?: string;
}

/**
 * A directory section: a heading and its task cards, as many beside each other
 * as fit (one on a phone, up to four on a wide screen). For screens that point
 * to other screens (Meer, Instellingen).
 */
export function TaskSection({ heading, children, className }: TaskSectionProps) {
  return (
    <section className={cx("flex flex-col gap-3", className)}>
      <h2 className="text-headline">{heading}</h2>
      <div className="grid gap-3 md:grid-cols-[repeat(auto-fill,minmax(20rem,1fr))]">
        {children}
      </div>
    </section>
  );
}

export interface TaskCardProps {
  href: string;
  icon: LucideIcon;
  title: string;
  /** One short line on what is behind it. */
  description?: string | undefined;
  /** Opens in a new tab, so the app stays where it is (the privacy page). */
  newTab?: boolean;
}

/**
 * A task as a card: icon, title and one short line. The whole card is the
 * link; it navigates, so it needs no chevron.
 */
export function TaskCard({
  href,
  icon: Icon,
  title,
  description,
  newTab = false,
}: TaskCardProps) {
  // The title alone is the link's name ("Kiosks"); the line under it is its
  // description, so a screen reader doesn't read one long name. Ids come from the
  // href, which is unique on a page of task cards.
  const base = `taak-${href.replace(/[^a-z0-9]+/gi, "-")}`;
  const link = {
    "aria-labelledby": newTab ? `${base}-titel ${base}-tab` : `${base}-titel`,
    "aria-describedby": description ? `${base}-uitleg` : undefined,
    className:
      "focus-ring flex min-h-[4.5rem] items-start gap-4 rounded-card bg-card p-4 shadow-card transition-colors duration-(--duration-feedback) hover:bg-fill active:bg-pressed active:duration-0",
  };
  const content = (
    <>
      <span
        aria-hidden="true"
        className="flex size-11 shrink-0 items-center justify-center rounded-control bg-fill text-forest"
      >
        <Icon className="size-6" strokeWidth={1.75} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span id={`${base}-titel`} className="text-body font-bold break-words">
          {title}
        </span>
        {description ? (
          <span id={`${base}-uitleg`} className="text-subhead break-words text-ink-2">
            {description}
          </span>
        ) : null}
      </span>
      {newTab ? (
        <>
          <ExternalLink
            aria-hidden="true"
            className="mt-0.5 size-5 shrink-0 text-ink-3"
            strokeWidth={2}
          />
          <span id={`${base}-tab`} className="sr-only">
            {t("ui.opensNewTab")}
          </span>
        </>
      ) : null}
    </>
  );
  return newTab ? (
    <a href={href} target="_blank" rel="noopener" {...link}>
      {content}
    </a>
  ) : (
    <Link href={href as Route} {...link}>
      {content}
    </Link>
  );
}
