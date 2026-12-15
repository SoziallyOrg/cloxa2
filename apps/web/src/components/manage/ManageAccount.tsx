"use client";

import { createContext, use, useMemo, type ReactNode } from "react";
import { Clock, ShieldCheck } from "lucide-react";

import { t } from "@cloxa/i18n";

import { queuedCountFor } from "@/lib/offline/browser";

import { AccountMenu } from "../auth/AccountMenu";
import { SessionRows } from "../auth/SessionActions";

export interface ManageAccount {
  /** "Mia T.": the sidebar trigger. */
  shortName: string;
  /** "Mia Testmanager" (or the email when there is no employee row): the menu heading. */
  fullName: string;
  /** A manager who also clocks gets "Naar mijn klok". */
  canClock: boolean;
  /** Their own employee row: the clock bar can queue clock actions for it. */
  employeeId: string | null;
}

interface AccountContextValue {
  employeeId: string | null;
}

const AccountContext = createContext<AccountContextValue | null>(null);

const NOTHING_QUEUED = () => Promise.resolve(0);

/** Signing out warns about clock actions the clock bar still has queued on this device. */
function useQueuedCount(): () => Promise<number> {
  const context = use(AccountContext);
  const employeeId = context?.employeeId ?? null;
  return employeeId === null ? NOTHING_QUEUED : () => queuedCountFor(employeeId);
}

/** Tells the sign-out rows of the `/manage` frame which clock actions to warn about. */
export function ManageAccountProvider({
  account,
  children,
}: {
  account: ManageAccount;
  children: ReactNode;
}) {
  const value = useMemo(
    () => ({ employeeId: account.employeeId }),
    [account.employeeId],
  );
  return <AccountContext value={value}>{children}</AccountContext>;
}

/** Avatar, name and arrow at the bottom of the desktop sidebar; opens the account menu. */
export function ManageAccountButton({ account }: { account: ManageAccount }) {
  const queuedCount = useQueuedCount();
  return (
    <AccountMenu
      placement="sidebar"
      shortName={account.shortName}
      fullName={account.fullName}
      links={[
        ...(account.canClock
          ? [{ href: "/app", icon: Clock, label: t("manageNav.switchToEmployee") }]
          : []),
        {
          href: "/manage/beveiliging/instellen",
          icon: ShieldCheck,
          label: t("manageNav.security"),
        },
      ]}
      queuedCount={queuedCount}
    />
  );
}

/** "Afmelden" and "Overal afmelden" for `/manage` pages. */
export function ManageSessionRows({ heading }: { heading?: string } = {}) {
  return (
    <SessionRows
      queuedCount={useQueuedCount()}
      {...(heading ? { variant: "buttons" as const, heading } : {})}
    />
  );
}
