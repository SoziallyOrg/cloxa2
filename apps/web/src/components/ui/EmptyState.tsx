import type { LucideIcon } from "lucide-react";
import { Inbox } from "lucide-react";
import type { ReactNode } from "react";

export interface EmptyStateProps {
  /** A Lucide icon for what is missing; an inbox by default. */
  icon?: LucideIcon;
  title: string;
  /** One friendly sentence: what will appear here, or what to do. */
  body?: string;
  /** At most one action, e.g. a "Nieuwe vraag" button. */
  action?: ReactNode;
  /** One line beside its icon, for a list that is one part of a page. */
  compact?: boolean;
}

/** A calm placeholder for lists with nothing in them yet — never an error. */
export function EmptyState({
  icon: Icon = Inbox,
  title,
  body,
  action,
  compact = false,
}: EmptyStateProps) {
  if (compact) {
    return (
      <div className="flex flex-wrap items-center gap-4 p-5">
        <span
          aria-hidden="true"
          className="flex size-11 shrink-0 items-center justify-center rounded-control bg-fill text-ink-2"
        >
          <Icon className="size-6" strokeWidth={1.75} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-body font-bold">{title}</p>
          {body ? <p className="text-subhead text-ink-2">{body}</p> : null}
        </div>
        {action}
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <span
        aria-hidden="true"
        className="mb-3 flex size-16 items-center justify-center rounded-clock bg-fill text-ink-2"
      >
        <Icon className="size-8" strokeWidth={1.5} />
      </span>
      <p className="text-title-3">{title}</p>
      {body ? <p className="max-w-sm text-body text-ink-2">{body}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}
