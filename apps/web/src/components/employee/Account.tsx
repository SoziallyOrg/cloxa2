"use client";

import { createContext, use, type ReactNode } from "react";
import { Settings } from "lucide-react";

import { t } from "@cloxa/i18n";

import { queuedCountFor } from "@/lib/offline/browser";

import { AccountMenu } from "../auth/AccountMenu";
import { initials } from "./account-name";

export interface Account {
  employeeId: string;
  /** "Jan J.": the visible trigger. */
  shortName: string;
  /** "Jan Janssens": the menu's heading. */
  fullName: string;
}

interface AccountContextValue {
  account: Account;
}

const AccountContext = createContext<AccountContextValue | null>(null);

function useAccount(): AccountContextValue {
  const value = use(AccountContext);
  if (!value) throw new Error("AccountButton needs an AccountProvider");
  return value;
}

/** Gives the account triggers of the `/app` frame the signed-in person. */
export function AccountProvider({
  account,
  children,
}: {
  account: Account;
  children: ReactNode;
}) {
  return <AccountContext value={{ account }}>{children}</AccountContext>;
}

/** The profile card on Ik: a forest tile with the initials, and the full name. */
export function AccountCard() {
  const { account } = useAccount();
  return (
    <div className="flex items-center gap-4 rounded-card bg-card p-4 shadow-card">
      <span
        aria-hidden="true"
        className="on-forest flex size-14 shrink-0 items-center justify-center rounded-clock bg-forest text-title-3 text-white"
      >
        {initials(account.fullName)}
      </span>
      <p className="min-w-0 text-title-3 break-words">{account.fullName}</p>
    </div>
  );
}

export interface AccountButtonProps {
  /**
   * `bar`: avatar, name and arrow as the trailing button of a phone
   * navigation bar. `sidebar`: the same at the bottom of the desktop sidebar.
   */
  placement: "bar" | "sidebar";
}

/** The account menu: always named after the person ("Jan J."). */
export function AccountButton({ placement }: AccountButtonProps) {
  const { account } = useAccount();
  return (
    <AccountMenu
      placement={placement}
      shortName={account.shortName}
      fullName={account.fullName}
      links={[
        { href: "/app/instellingen", icon: Settings, label: t("account.settings") },
      ]}
      queuedCount={() => queuedCountFor(account.employeeId)}
    />
  );
}
