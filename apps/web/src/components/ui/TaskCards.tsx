import Link from "next/link";
import type { Route } from "next";
import type { LucideIcon } from "lucide-react";
import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";

import { t } from "@cloxa/i18n";

import { cx } from "./cx";
import { PRESSABLE_SURFACE } from "./pressable";

export interface TaskSectionProps {
  /** The section's heading (an `h2`). */
  heading: string;
  children: ReactNode;
  /** A quiet explanation under the cards. */
  footer?: ReactNode;
  /**
   * The section takes the whole page: up to four beside each other, and the cards keep
   * the same width in every section, so they stand in the same columns.
   */
  wide?: boolean;
}

/**
 * A directory section: a heading and its task cards. Two beside each other where
 * the section itself is wide enough (it can be one column of a page), a single card
 * takes the whole width. For screens that point to other screens (Meer, Ik).
 */
export function TaskSection({
  heading,
  children,
  footer,
  wide = false,
}: TaskSectionProps) {
  return (
    <section className="@container flex min-w-0 flex-col gap-3">
      <h2 className="text-headline">{heading}</h2>
      <div
        className={cx(
          "grid gap-3 @2xl:grid-cols-2",
          wide ? "@min-[84rem]:grid-cols-4" : "[&>:only-child]:col-span-full",
        )}
      >
        {children}
      </div>
      {footer ? <p className="px-1 text-subhead text-ink-2">{footer}</p> : null}
    </section>
  );
}

/** The card's box alone, for a loading screen. */
export const TASK_CARD_BOX =
  "flex min-h-[4.5rem] w-full items-start gap-4 rounded-card bg-card p-4 text-left shadow-card";

/** The card itself, for a link or for a button that opens a panel. */
export const TASK_CARD = cx("focus-ring", TASK_CARD_BOX, PRESSABLE_SURFACE);

export interface TaskCardContentProps {
  icon: LucideIcon;
  title: ReactNode;
  titleId?: string;
  /** One short line on what is behind it. */
  description?: ReactNode;
  descriptionId?: string;
  /** What the card does, for one that acts instead of opening a screen ("Wijzigen"). */
  action?: string | undefined;
}

/**
 * The inside of a card: an icon tile, the title with its line, and an action word. The
 * word stands under the text on a phone: beside it, longer words would break.
 */
export function TaskCardContent({
  icon: Icon,
  title,
  titleId,
  description,
  descriptionId,
  action,
}: TaskCardContentProps) {
  return (
    <>
      <span
        aria-hidden="true"
        className="flex size-11 shrink-0 items-center justify-center rounded-control bg-fill text-forest"
      >
        <Icon className="size-6" strokeWidth={1.75} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-x-4 gap-y-1 sm:flex-row">
        <span className="flex min-w-0 flex-col gap-0.5 sm:flex-1">
          <span id={titleId} className="text-body font-bold break-words">
            {title}
          </span>
          {description ? (
            <span id={descriptionId} className="text-subhead break-words text-ink-2">
              {description}
            </span>
          ) : null}
        </span>
        {action ? (
          <span className="shrink-0 text-body font-semibold text-forest">{action}</span>
        ) : null}
      </span>
    </>
  );
}

export interface TaskCardProps extends Pick<TaskCardContentProps, "icon" | "action"> {
  href: string;
  title: string;
  /** One short line on what is behind it. */
  description?: string | undefined;
  /** Only on phones: wider screens have it in the sidebar. */
  phoneOnly?: boolean;
  /** Opens in a new tab, so the app stays where it is (the privacy page). */
  newTab?: boolean;
  /**
   * A file the server sends as a download, not a screen: a plain link. Without the
   * `download` attribute, so a refusal ("te vaak") is a page people can read.
   */
  download?: boolean;
}

/**
 * A task as a card: icon, title and one short line. The whole card is the
 * link; it navigates, so it needs no chevron.
 */
export function TaskCard({
  href,
  icon,
  title,
  description,
  action,
  phoneOnly = false,
  newTab = false,
  download = false,
}: TaskCardProps) {
  // The title alone is the link's name ("Kiosks"); the line under it is its
  // description, so a screen reader doesn't read one long name. Ids come from the
  // href, which is unique on a page of task cards.
  const base = `taak-${href.replace(/[^a-z0-9]+/gi, "-")}`;
  const link = {
    "aria-labelledby": newTab ? `${base}-titel ${base}-tab` : `${base}-titel`,
    "aria-describedby": description ? `${base}-uitleg` : undefined,
    className: cx(TASK_CARD, phoneOnly && "md:hidden"),
  };
  const content = (
    <>
      <TaskCardContent
        icon={icon}
        title={title}
        titleId={`${base}-titel`}
        description={description}
        descriptionId={`${base}-uitleg`}
        action={action}
      />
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
  if (newTab) {
    return (
      <a href={href} target="_blank" rel="noopener" {...link}>
        {content}
      </a>
    );
  }
  return download ? (
    <a href={href} {...link}>
      {content}
    </a>
  ) : (
    <Link href={href as Route} {...link}>
      {content}
    </Link>
  );
}

/** Cards of one kind where the number is not known: as many as fit, never a gap. */
export function TaskCardList({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <ul
      aria-label={label}
      className={cx(
        "grid gap-3 md:grid-cols-[repeat(auto-fit,minmax(20rem,1fr))]",
        className,
      )}
    >
      {children}
    </ul>
  );
}
