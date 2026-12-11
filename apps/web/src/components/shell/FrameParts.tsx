import { Building2 } from "lucide-react";

import { Logo, LogoMark } from "../brand/Logo";
import { cx } from "../ui/cx";
import { RoleSwitch } from "../ui/RoleSwitch";
import { shouldShowRoleSwitch } from "../ui/role-switch";

export interface FrameRoles {
  current: "app" | "manage";
  hasEmployee: boolean;
  canManage: boolean;
  /** Only passed when the person works for 2+ organizations (`organizationToShow`). */
  organizationName?: string | null;
}

/** The current organization, one small line (two at most for a long name). */
export function OrganizationName({
  name,
  tone = "on-light",
  className,
}: {
  name: string;
  tone?: "on-light" | "on-forest";
  className?: string;
}) {
  return (
    <p
      title={name}
      className={cx(
        "flex items-start gap-2 text-subhead",
        tone === "on-forest" ? "text-white/80" : "text-ink-2",
        className,
      )}
    >
      <Building2 aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span className="line-clamp-2 break-words">{name}</span>
    </p>
  );
}

/** Sidebar top: the logo (the app tile on tablets), the organization and the role switch. */
export function SidebarHead({ organizationName, ...roles }: FrameRoles) {
  return (
    <>
      <div className="flex justify-center px-1 lg:justify-start lg:px-2">
        <span className="hidden lg:inline-flex">
          <Logo />
        </span>
        <span className="lg:hidden">
          <LogoMark />
        </span>
      </div>
      {organizationName ? (
        <OrganizationName name={organizationName} className="hidden px-2 lg:flex" />
      ) : null}
      {shouldShowRoleSwitch(roles) ? (
        <>
          <div className="hidden lg:block">
            <RoleSwitch {...roles} />
          </div>
          <div className="lg:hidden">
            <RoleSwitch {...roles} variant="icons" />
          </div>
        </>
      ) : null}
    </>
  );
}

/** Phone top row: the logo left, the role switch right (only when there is one). */
export function PhoneTopBar({ organizationName, ...roles }: FrameRoles) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <Logo />
        {shouldShowRoleSwitch(roles) ? (
          <RoleSwitch {...roles} className="w-56 max-w-[62%]" />
        ) : null}
      </div>
      {organizationName ? <OrganizationName name={organizationName} /> : null}
    </div>
  );
}
