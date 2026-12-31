"use client";

import { createContext, use, useMemo, type ReactNode } from "react";

import { Logo } from "../brand/Logo";
import { OrganizationName } from "../shell/FrameParts";
import { RoleSwitch } from "../ui/RoleSwitch";
import { shouldShowRoleSwitch } from "../ui/role-switch";

interface KlokFrame {
  canManage: boolean;
  organizationName: string | null;
}

const CanManageContext = createContext<KlokFrame>({
  canManage: false,
  organizationName: null,
});

/** Tells Klok whether the role switch shows: Klok draws its own top row inside the hero. */
export function CanManageProvider({
  canManage,
  organizationName = null,
  children,
}: {
  canManage: boolean;
  organizationName?: string | null;
  children: ReactNode;
}) {
  const value = useMemo(
    () => ({ canManage, organizationName }),
    [canManage, organizationName],
  );
  return <CanManageContext value={value}>{children}</CanManageContext>;
}

/**
 * Phone top row for Klok: logo left, role switch right. Klok has no frame
 * top bar because the status block runs to the top of the screen, so the row
 * takes the block's colour (light letters on forest, dark on amber and white).
 */
export function KlokTopBar({ onForest }: { onForest: boolean }) {
  const { canManage, organizationName } = use(CanManageContext);
  const tone = onForest ? "on-forest" : "on-light";
  const roles = { current: "app", hasEmployee: true, canManage } as const;
  return (
    <div className="flex flex-col gap-2 px-gutter pt-[calc(env(safe-area-inset-top)+0.75rem)] md:hidden">
      <div className="flex items-center justify-between gap-3">
        <Logo tone={tone} />
        {shouldShowRoleSwitch(roles) ? (
          <RoleSwitch {...roles} tone={tone} className="w-56 max-w-[62%]" />
        ) : null}
      </div>
      {organizationName ? (
        <OrganizationName name={organizationName} tone={tone} />
      ) : null}
    </div>
  );
}
