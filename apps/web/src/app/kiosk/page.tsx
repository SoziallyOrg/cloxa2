import Link from "next/link";
import type { Route } from "next";
import type { ReactNode } from "react";

import { kioskBoard, type KioskBoard } from "@cloxa/db";
import { t } from "@cloxa/i18n";

import { KioskShell } from "@/components/kiosk/KioskShell";
import { KioskScreen } from "@/components/kiosk/KioskScreen";
import { AutoRefresh } from "@/components/manage/AutoRefresh";
import { Button, buttonClassName } from "@/components/ui/Button";
import { Heading } from "@/components/ui/Heading";
import { nowMs } from "@/lib/clock/now";
import { tileTime } from "@/lib/kiosk/day";
import { readKioskSecret } from "@/lib/kiosk/device-cookie";
import { kioskFailureCode } from "@/lib/kiosk/errors";
import { createAnonClient } from "@/lib/supabase/server";

import { forgetKioskAction } from "./actions";

const PAUSED_REFRESH_MS = 60_000;

function Message({
  title,
  body,
  children,
}: {
  title: string;
  body: string;
  children?: ReactNode;
}) {
  return (
    <main>
      <KioskShell className="items-center justify-center p-6">
        <div className="flex w-full max-w-lg flex-col gap-6 rounded-hero bg-card p-8 shadow-card">
          <Heading level={1}>{title}</Heading>
          <p className="text-body">{body}</p>
          {children}
        </div>
      </KioskShell>
    </main>
  );
}

/**
 * The shared tablet. Only the device secret (cookie `cx_kiosk`) identifies
 * it, and every call goes through the anon client, so a login in the same
 * browser changes nothing here.
 */
export default async function KioskPage() {
  const deviceSecret = await readKioskSecret();
  if (deviceSecret === null) {
    return (
      <Message title={t("kiosk.unpairedTitle")} body={t("kiosk.unpairedBody")}>
        <Link
          href={"/kiosk/koppelen" as Route}
          className={buttonClassName("primary", "xl")}
        >
          {t("kiosk.unpairedAction")}
        </Link>
      </Message>
    );
  }

  let board: KioskBoard;
  try {
    board = await kioskBoard(createAnonClient(), { deviceSecret });
  } catch (error) {
    const code = kioskFailureCode(error);
    if (code === "device_unknown") {
      // Server Components cannot delete cookies; the button's action does.
      return (
        <Message title={t("kiosk.revokedTitle")} body={t("kiosk.revokedBody")}>
          <form action={forgetKioskAction}>
            <Button type="submit" size="xl">
              {t("kiosk.revokedAction")}
            </Button>
          </form>
        </Message>
      );
    }
    if (code === "site_inactive") {
      // A manager can reactivate the site at any time: look again every minute.
      return (
        <Message title={t("kiosk.siteInactiveTitle")} body={t("kiosk.siteInactive")}>
          <AutoRefresh intervalMs={PAUSED_REFRESH_MS} />
        </Message>
      );
    }
    if (code === "device_paused") {
      return (
        <Message title={t("kiosk.pausedTitle")} body={t("kiosk.pausedBody")}>
          <AutoRefresh intervalMs={PAUSED_REFRESH_MS} />
        </Message>
      );
    }
    throw error;
  }

  const now = nowMs();
  return (
    <main className="min-h-screen">
      <KioskScreen
        place={{
          organizationName: board.organizationName,
          siteName: board.siteName,
        }}
        serverNow={now}
        employees={board.people.map((person) => ({
          id: person.employeeId,
          name: person.displayName,
          hasPin: person.hasPin,
          state: person.state,
          time: tileTime(person.events, now),
        }))}
      />
    </main>
  );
}
