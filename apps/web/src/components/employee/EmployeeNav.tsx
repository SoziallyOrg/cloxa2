"use client";

import { usePathname } from "next/navigation";
import { CalendarDays, Clock, MessageSquare, UserRound } from "lucide-react";

import { t } from "@cloxa/i18n";

import type { ClockBarData } from "@/lib/clock/bar";
import type { ManagerChange } from "@/lib/employee/manager-changes";

import { ClockBar, ClockBarProvider, ClockBarSpacer } from "../clock/ClockBar";
import { OrganizationName, PhoneTopBar, SidebarHead } from "../shell/FrameParts";
import { SidebarLayout, SidebarNav } from "../ui/SidebarLayout";
import { TabBar, type NavItem } from "../ui/TabBar";
import { ManagerChangeNotices } from "./ManagerChangeNotices";
import { NewAnswerNotice, useUnseenAnswer } from "./NewAnswer";
import { AccountButton } from "./Account";
import { CanManageProvider } from "./roles";

function navItems(
  pathname: string,
  pendingQuestions: number,
  unseenAnswer: boolean,
): NavItem[] {
  return [
    {
      key: "clock",
      label: t("bottomNav.clock"),
      href: "/app",
      icon: Clock,
      current: pathname === "/app",
    },
    {
      key: "hours",
      label: t("bottomNav.hours"),
      href: "/app/uren",
      icon: CalendarDays,
      current: pathname.startsWith("/app/uren"),
    },
    {
      key: "questions",
      label: t("bottomNav.questions"),
      href: "/app/vragen",
      icon: MessageSquare,
      current: pathname.startsWith("/app/vragen"),
      count: pendingQuestions,
      dot: unseenAnswer,
      ...(pendingQuestions > 0
        ? {
            accessibleLabel: t("bottomNav.questionsPendingLabel", {
              count: pendingQuestions,
            }),
          }
        : unseenAnswer
          ? { accessibleLabel: t("bottomNav.questionsNewAnswerLabel") }
          : {}),
    },
    {
      key: "me",
      label: t("bottomNav.me"),
      href: "/app/instellingen",
      icon: UserRound,
      current: pathname.startsWith("/app/instellingen"),
    },
  ];
}

export interface EmployeeFrameProps {
  /** Questions still waiting for a manager: the Vragen badge. */
  pendingQuestions: number;
  /** For the device-local "new answer" marker (`lib/employee/seen`). */
  employeeId: string;
  /** Newest `decided_at` of a request that is no longer pending, or null. */
  latestDecidedAt: string | null;
  /** Recent changes by a manager to this person's hours (the Klok notice). */
  managerChanges: readonly ManagerChange[];
  /** The person also has a manager, admin or owner role: the role switch shows. */
  canManage: boolean;
  /** Current organization, only for people with 2+ (`organizationToShow`). */
  organizationName?: string | null;
  /** Set while they are clocked in: the clock bar (off the Klok screen). */
  clockBar: ClockBarData | null;
  children: React.ReactNode;
}

/**
 * The `/app` frame: Klok, Uren, Vragen and Ik as a tab bar on phones and a
 * white sidebar (with the account at the bottom) on desktop. The clock bar
 * shows whenever someone is clocked in and not on Klok.
 */
export function EmployeeFrame({
  pendingQuestions,
  employeeId,
  latestDecidedAt,
  managerChanges,
  canManage,
  organizationName = null,
  clockBar,
  children,
}: EmployeeFrameProps) {
  const pathname = usePathname();
  const unseenAnswer = useUnseenAnswer(employeeId, latestDecidedAt);
  const items = navItems(
    pathname,
    pendingQuestions,
    unseenAnswer && pathname !== "/app/vragen",
  );
  const label = t("bottomNav.label");
  const roles = {
    current: "app",
    hasEmployee: true,
    canManage,
    organizationName,
  } as const;
  // Klok draws its own top row inside the status block; Uren has a wide table.
  const onKlok = pathname === "/app";
  const wide = onKlok || pathname.startsWith("/app/uren");

  return (
    <ClockBarProvider data={clockBar}>
      <CanManageProvider canManage={canManage} organizationName={organizationName}>
        <SidebarLayout
          wide={wide}
          {...(onKlok ? {} : { topBar: <PhoneTopBar {...roles} /> })}
          organization={
            organizationName ? <OrganizationName name={organizationName} /> : null
          }
          contentEnd={<ClockBarSpacer placement="content" />}
          sidebar={
            <>
              <SidebarHead {...roles} />
              <SidebarNav items={items} label={label} />
              <div className="mt-auto flex flex-col gap-3">
                <ClockBarSpacer placement="sidebar" />
                <AccountButton placement="sidebar" />
              </div>
            </>
          }
          tabBar={<TabBar items={items} label={label} />}
        >
          {onKlok ? (
            <ManagerChangeNotices
              employeeId={employeeId}
              changes={managerChanges}
              fallback={unseenAnswer ? <NewAnswerNotice /> : null}
            />
          ) : null}
          {children}
        </SidebarLayout>
        <ClockBar data={clockBar} />
      </CanManageProvider>
    </ClockBarProvider>
  );
}
