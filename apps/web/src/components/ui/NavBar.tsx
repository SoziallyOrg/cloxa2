import Link from "next/link";
import type { Route } from "next";
import type { LucideIcon } from "lucide-react";
import { ArrowLeft, ChevronRight } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";

import { t } from "@cloxa/i18n";

import { BackNavLink } from "./BackNavLink";
import { cx } from "./cx";
import { RefreshButton } from "./RefreshButton";

export type NavBarBack =
  | {
      href: string;
      label: string;
      /** Only below 768px: from there the page is in the sidebar itself (Exports). */
      phoneOnly?: boolean;
      onClick?: never;
    }
  | { onClick: () => void; label: string; href?: never; phoneOnly?: never };

export interface NavBarProps {
  /** The page title (the page's `h1`). */
  title: string;
  /**
   * Pushed pages: where "back" goes, named by its place ("Team"). Phones get
   * a text link "Terug naar Team", desktops a breadcrumb "Team / {title}". A
   * link, or a button for steps within one page (the correction wizard).
   */
  back?: NavBarBack;
  /** Page actions, right of the title on desktop: `NavBarButton`s. */
  trailing?: ReactNode;
  /** One quiet line under the title, e.g. today's date. */
  subtitle?: ReactNode;
  /**
   * A "Vernieuwen" button with the time of the last update, for live
   * screens. `autoIntervalMs` also refreshes by itself while the tab is shown.
   */
  refresh?: boolean | { at: number; autoIntervalMs?: number };
}

/**
 * The page header: a way back when pushed, the title with a quiet subtitle,
 * and the page actions on the right. A plain server component: no sticky or
 * translucent bar, the page just scrolls.
 */
export function NavBar({ title, back, trailing, subtitle, refresh }: NavBarProps) {
  return (
    <header className="flex w-full flex-col gap-2 px-gutter pt-3 pb-5 md:px-gutter-desktop md:pt-8">
      {back ? (
        // Not on paper: there is no way back there.
        <div className="contents print:hidden">
          {/* A step within one page (the wizard) keeps a plain "Terug" at every width. */}
          <div
            className={cx(
              "-ml-3",
              back.phoneOnly ? "md:hidden" : back.href !== undefined && "xl:hidden",
            )}
          >
            <BackLink {...back} />
          </div>
          {back.href !== undefined && !back.phoneOnly ? (
            <Breadcrumbs href={back.href} label={back.label} title={title} />
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex max-w-full min-w-0 flex-col gap-1">
          <h1 className="text-large-title break-words focus:outline-none md:text-[40px] md:leading-[44px]">
            {title}
          </h1>
          {subtitle || refresh ? (
            // "Vernieuwen" always comes first, so on every page it is in the same place;
            // the date or week number follows it on one line from 768px.
            <div className="flex flex-col gap-x-5 md:flex-row md:flex-wrap md:items-center">
              {refresh ? (
                <RefreshButton
                  {...(typeof refresh === "object"
                    ? { updatedAt: refresh.at, autoIntervalMs: refresh.autoIntervalMs }
                    : {})}
                />
              ) : null}
              {subtitle ? (
                <p className="max-w-readable text-subhead text-ink-2">{subtitle}</p>
              ) : null}
            </div>
          ) : null}
        </div>
        {/* Takes its own line when it does not fit beside the title, and wraps there. */}
        {trailing ? (
          <div className="flex max-w-full flex-wrap items-center gap-2">{trailing}</div>
        ) : null}
      </div>
    </header>
  );
}

const BACK =
  "focus-ring inline-flex min-h-bar-button max-w-full min-w-0 items-center gap-2 rounded-control px-3 text-body font-semibold text-forest pressable hover:bg-fill";

/** Phones: a plain text link with an arrow, "Terug naar {plek}". */
function BackLink({ href, onClick, label }: NavBarBack) {
  const content = (
    <>
      <ArrowLeft aria-hidden="true" className="size-5 shrink-0" strokeWidth={2.25} />
      <span className="truncate">
        {onClick ? label : t("ui.backTo", { place: label })}
      </span>
    </>
  );
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={BACK}>
        {content}
      </button>
    );
  }
  return (
    <BackNavLink href={href} className={BACK}>
      {content}
    </BackNavLink>
  );
}

const CRUMB =
  "focus-ring inline-flex min-h-touch-target items-center rounded-control px-1 text-body font-semibold text-forest underline-offset-4 hover:underline";

/** Desktop (xl): "Team / Amina Peeters"; the current page is not a link. */
function Breadcrumbs({
  href,
  label,
  title,
}: {
  href: string;
  label: string;
  title: string;
}) {
  return (
    <nav aria-label={t("ui.breadcrumb")} className="-ml-1 hidden xl:block">
      <ol className="flex flex-wrap items-center gap-1 text-body">
        <li className="flex items-center">
          <BackNavLink href={href} className={CRUMB}>
            {label}
          </BackNavLink>
        </li>
        <li className="flex min-w-0 items-center gap-1">
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-ink-3" />
          <span aria-current="page" className="truncate text-ink-2">
            {title}
          </span>
        </li>
      </ol>
    </nav>
  );
}

type NavBarButtonBase = {
  /** Emphasised (forest), for the confirming action such as "Klaar". */
  strong?: boolean;
};

type NavBarTextButton = NavBarButtonBase & {
  children: string;
  icon?: never;
  label?: never;
};
type NavBarIconButton = NavBarButtonBase & {
  icon: LucideIcon;
  /** The accessible name of an icon-only button. */
  label: string;
  children?: never;
};

export type NavBarButtonProps = (NavBarTextButton | NavBarIconButton) &
  (
    | ({ href: string } & { type?: never; onClick?: never })
    | ({ href?: never } & Omit<
        ButtonHTMLAttributes<HTMLButtonElement>,
        "className" | "children"
      >)
  );

/** A page action: text ("Klaar", "Bewerk") or an icon, 48px target. */
export function NavBarButton(props: NavBarButtonProps) {
  const { strong = false, icon: Icon, label, children, ...rest } = props;
  const className = cx(
    "pressable focus-ring inline-flex min-h-bar-button min-w-bar-button items-center justify-center rounded-control px-4 text-body font-bold",
    strong
      ? "bg-forest text-white not-disabled:hover:bg-forest-deep"
      : "border-[1.5px] border-line bg-card text-ink not-disabled:hover:bg-fill",
  );
  const content = Icon ? (
    <Icon aria-hidden="true" className="size-6" strokeWidth={2} />
  ) : (
    children
  );

  if ("href" in rest && rest.href !== undefined) {
    return (
      <Link href={rest.href as Route} aria-label={label} className={className}>
        {content}
      </Link>
    );
  }
  const { type = "button", ...button } =
    rest as ButtonHTMLAttributes<HTMLButtonElement>;
  return (
    <button {...button} type={type} aria-label={label} className={className}>
      {content}
    </button>
  );
}
