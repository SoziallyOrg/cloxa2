"use client";

import type { ReactNode } from "react";
import { ChevronDown, LogOut, MonitorSmartphone, type LucideIcon } from "lucide-react";

import { t } from "@cloxa/i18n";

import { initials } from "../employee/account-name";
import { ActivityIndicator } from "../ui/ActivityIndicator";
import { cx } from "../ui/cx";
import { Popover, PopoverButton, PopoverHeading, PopoverLink } from "../ui/Popover";
import { useSignOut } from "./SessionActions";

export interface AccountMenuLink {
  href: string;
  label: string;
  icon: LucideIcon;
}

export interface AccountMenuProps {
  /** "Jan J.": next to the avatar. */
  shortName: string;
  /** "Jan Janssens": the menu's heading. */
  fullName: string;
  links: readonly AccountMenuLink[];
  /** Reads how many clock actions are still queued, right when signing out is pressed. */
  queuedCount: () => Promise<number>;
  /**
   * `sidebar`: the bottom of the desktop sidebar (initials only on narrow
   * sidebars). `bar`: the trailing button of a phone navigation bar.
   */
  placement: "sidebar" | "bar";
}

const TRIGGER: Record<AccountMenuProps["placement"], string> = {
  sidebar:
    "focus-ring flex min-h-touch-target w-full items-center justify-center gap-3 rounded-control px-2 text-left text-body font-semibold text-ink pressable hover:bg-fill lg:justify-start",
  bar: "focus-ring -mr-1 inline-flex min-h-bar-button max-w-[45vw] items-center gap-2 rounded-control px-2 text-body font-semibold text-ink-2 pressable md:hidden",
};

/**
 * The account menu: avatar, name and a small arrow open a popover with the
 * person's links and signing out. Signing out may ask first; that alert opens
 * only after the popover has closed, and focus returns to this trigger.
 */
export function AccountMenu({
  shortName,
  fullName,
  links,
  queuedCount,
  placement,
}: AccountMenuProps) {
  const { pending, press, alert } = useSignOut(queuedCount);
  const sidebar = placement === "sidebar";

  const trigger: ReactNode = (
    <>
      <span
        aria-hidden="true"
        className={cx(
          "flex shrink-0 items-center justify-center rounded-control bg-fill text-footnote font-bold text-forest",
          sidebar ? "size-9" : "size-8",
        )}
      >
        {initials(fullName)}
      </span>
      <span
        className={cx(
          "min-w-0 truncate",
          sidebar ? "sr-only flex-1 lg:not-sr-only" : "",
        )}
      >
        {shortName}
      </span>
      {/* The menu closes on "Afmelden": the trigger then shows that it is working. */}
      {pending ? (
        <ActivityIndicator size="sm" />
      ) : (
        <ChevronDown
          aria-hidden="true"
          className={cx("size-4 shrink-0 text-ink-3", sidebar && "hidden lg:block")}
          strokeWidth={2.5}
        />
      )}
    </>
  );

  return (
    <>
      <Popover
        trigger={trigger}
        triggerClassName={TRIGGER[placement]}
        label={t("account.open")}
        align={sidebar ? "start" : "end"}
        matchTriggerWidth={sidebar}
      >
        <PopoverHeading>{fullName}</PopoverHeading>
        {links.map(({ href, label, icon: Icon }) => (
          <PopoverLink key={href} href={href}>
            <Icon
              aria-hidden="true"
              className="size-5 shrink-0 text-ink-2"
              strokeWidth={1.75}
            />
            {label}
          </PopoverLink>
        ))}
        <PopoverButton disabled={pending} onClick={() => press("local")}>
          <LogOut
            aria-hidden="true"
            className="size-5 shrink-0 text-ink-2"
            strokeWidth={1.75}
          />
          {t("session.logout")}
        </PopoverButton>
        <PopoverButton disabled={pending} onClick={() => press("global")}>
          <MonitorSmartphone
            aria-hidden="true"
            className="size-5 shrink-0 text-ink-2"
            strokeWidth={1.75}
          />
          {t("session.logoutEverywhere")}
        </PopoverButton>
      </Popover>
      {alert}
    </>
  );
}
