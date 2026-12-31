import { redirect } from "next/navigation";
import { Tablet } from "lucide-react";

import { KIOSK_ROSTER_VIEWS } from "@cloxa/db";
import { formatBrusselsDate, formatBrusselsTime, t } from "@cloxa/i18n";

import type { KioskDisplay } from "@/components/manage/KioskDisplayPanel";
import { KioskRow, KioskTableRow, NewKiosk } from "@/components/manage/KioskSheets";
import { DataHead, DataTable, Th } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import { Section } from "@/components/ui/List";
import {
  ListNav,
  ListResults,
  ListToolbar,
  NoResults,
  type ToolbarFilter,
} from "@/components/ui/ListToolbar";
import { NavBar } from "@/components/ui/NavBar";
import { PageContent } from "@/components/ui/PageContent";
import { requireManager } from "@/lib/auth/context";
import { nowMs } from "@/lib/clock/now";
import { env } from "@/lib/env.server";
import { parseListParams, type ListSpec } from "@/lib/list/filter-state";
import { previewHold } from "@/lib/preview";
import { createClient } from "@/lib/supabase/server";

import {
  createKioskAction,
  newPairingCodeAction,
  revokeKioskAction,
  setKioskDisplayAction,
  unpauseKioskAction,
} from "./actions";
import { shownDevices } from "./filter";
import { pageTitle } from "@/lib/page-title";

export const metadata = pageTitle("manageKiosks.heading");

/** Location (an id) and status. "In gebruik" is the default: no value in the URL. */
const KIOSKS_SPEC = {
  site: { kind: "id" },
  toon: { kind: "enum", values: ["ingetrokken", "alle"] },
} as const satisfies ListSpec;

interface DeviceRow {
  id: string;
  site_id: string;
  name: string;
  status: string;
  last_seen_at: string | null;
  paused_until: string | null;
  roster_view: string;
  show_own_hours: boolean;
}

function displayOf(device: DeviceRow): KioskDisplay {
  return {
    // A CHECK in the database allows no other value; an unknown one shows the least.
    rosterView:
      KIOSK_ROSTER_VIEWS.find((view) => view === device.roster_view) ?? "names",
    showOwnHours: device.show_own_hours,
  };
}

function isPaused(device: DeviceRow, now: number): boolean {
  return (
    device.status === "active" &&
    device.paused_until !== null &&
    Date.parse(device.paused_until) > now
  );
}

function deviceStatus(device: DeviceRow, siteActive: boolean, now: number): string {
  if (device.status !== "active") return t("manageKiosks.statusRevoked");
  if (!siteActive) return t("manageKiosks.statusSiteInactive");
  if (isPaused(device, now)) return t("manageKiosks.statusPaused");
  if (device.last_seen_at === null) return t("manageKiosks.neverSeen");
  return t("manageKiosks.statusActive");
}

function lastSeen(device: DeviceRow): string | undefined {
  if (device.last_seen_at === null) return undefined;
  const at = new Date(device.last_seen_at);
  return t("manageKiosks.lastSeen", {
    date: formatBrusselsDate(at),
    time: formatBrusselsTime(at),
  });
}

/** Owners and admins: the shared tablets per site, their pairing codes and revocation. */
export default async function ManageKiosksPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await requireManager();
  if (context.membership.role !== "owner" && context.membership.role !== "admin") {
    redirect("/manage/meer");
  }
  await previewHold();
  const organizationId = context.membership.organizationId;
  const supabase = await createClient();
  const now = nowMs();
  const values = parseListParams(KIOSKS_SPEC, await searchParams);

  const [sitesResult, devicesResult] = await Promise.all([
    supabase
      .from("sites")
      .select("id, name, active")
      .eq("organization_id", organizationId)
      .order("name"),
    // Never `*`: secret_hash is not granted, and must never be asked for.
    supabase
      .from("kiosk_devices")
      .select(
        "id, site_id, name, status, last_seen_at, paused_until, roster_view, show_own_hours",
      )
      .eq("organization_id", organizationId)
      .order("created_at"),
  ]);
  if (sitesResult.error) throw new Error(`sites_unavailable:${sitesResult.error.code}`);
  if (devicesResult.error) {
    throw new Error(`kiosk_devices_unavailable:${devicesResult.error.code}`);
  }

  const sites = sitesResult.data;
  const devices: DeviceRow[] = devicesResult.data;
  const activeSites = sites.filter((site) => site.active);
  const pairUrl = new URL("/kiosk/koppelen", env.CLOXA_SITE_URL).toString();
  const siteId =
    values.site && sites.some((site) => site.id === values.site) ? values.site : null;
  const show = values.toon ?? null;
  const shown = shownDevices(devices, siteId, show);
  const sitesWithDevices = sites
    .map((site) => ({
      site,
      devices: shown.filter((device) => device.site_id === site.id),
    }))
    .filter((group) => group.devices.length > 0);

  const filters: ToolbarFilter[] = [
    ...(sites.length > 1
      ? [
          {
            kind: "select" as const,
            key: "site",
            label: t("manage.siteFilterLabel"),
            allLabel: t("manage.siteFilterAll"),
            options: sites.map((site) => ({ value: site.id, label: site.name })),
            primary: true,
          },
        ]
      : []),
    {
      kind: "select",
      key: "toon",
      label: t("manageKiosks.filterStatus"),
      allLabel: t("manageKiosks.filterInUse"),
      options: [
        { value: "ingetrokken", label: t("manageKiosks.filterRevoked") },
        { value: "alle", label: t("manageKiosks.filterAll") },
      ],
      primary: true,
    },
  ];

  return (
    <PageContent>
      <NavBar
        title={t("manageKiosks.heading")}
        back={{
          href: "/manage/meer",
          label: t("manageMore.heading"),
          phoneOnly: true,
        }}
        refresh={{ at: now }}
        trailing={
          activeSites.length > 0 ? (
            <NewKiosk
              sites={activeSites.map((site) => ({ id: site.id, name: site.name }))}
              pairUrl={pairUrl}
              action={createKioskAction}
            />
          ) : null
        }
      />
      <div className="flex flex-col gap-7 px-gutter pb-10 md:px-gutter-desktop">
        <p className="-mt-2 max-w-readable text-subhead text-ink-2">
          {t("manageKiosks.intro")}
        </p>
        {devices.length === 0 ? (
          <div className="rounded-card bg-card shadow-card">
            <EmptyState
              icon={Tablet}
              title={t("manageKiosks.emptyTitle")}
              body={t("manageKiosks.emptyBody")}
            />
          </div>
        ) : (
          <ListNav
            basePath="/manage/meer/kiosks"
            spec={KIOSKS_SPEC}
            values={{ site: siteId, toon: show }}
            filterKeys={["site", "toon"]}
          >
            <ListToolbar
              filters={filters}
              count={
                shown.length === 0
                  ? null
                  : t("list.countKiosks", { count: shown.length })
              }
            />
            <ListResults className="flex flex-col gap-7">
              {shown.length === 0 ? (
                siteId === null && show === null ? (
                  <div className="rounded-card bg-card shadow-card">
                    <EmptyState icon={Tablet} title={t("manageKiosks.noneInUse")} />
                  </div>
                ) : (
                  <NoResults kind="items" />
                )
              ) : (
                <>
                  <div className="hidden lg:block">
                    <DataTable label={t("manageKiosks.heading")}>
                      <DataHead>
                        <Th>{t("manageKiosks.nameColumn")}</Th>
                        <Th>{t("manageKiosks.siteLabel")}</Th>
                        <Th>{t("manageKiosks.statusColumn")}</Th>
                        <Th>{t("manageKiosks.lastSeenColumn")}</Th>
                        <Th>
                          <span className="sr-only">{t("manageKiosks.manage")}</span>
                        </Th>
                      </DataHead>
                      <tbody>
                        {sitesWithDevices.flatMap(({ site, devices: siteDevices }) =>
                          siteDevices.map((device) => (
                            <KioskTableRow
                              key={device.id}
                              siteName={site.name}
                              deviceId={device.id}
                              deviceName={device.name}
                              place={{
                                organizationName: context.membership.organizationName,
                                siteName: site.name,
                              }}
                              subtitle={lastSeen(device)}
                              statusLabel={deviceStatus(device, site.active, now)}
                              active={device.status === "active"}
                              siteActive={site.active}
                              paused={isPaused(device, now)}
                              display={displayOf(device)}
                              displayAction={setKioskDisplayAction}
                              pairUrl={pairUrl}
                              newCodeAction={newPairingCodeAction}
                              unpauseAction={unpauseKioskAction}
                              revokeAction={revokeKioskAction}
                            />
                          )),
                        )}
                      </tbody>
                    </DataTable>
                  </div>
                  <div className="flex flex-col gap-7 lg:hidden">
                    {sitesWithDevices.map(({ site, devices: siteDevices }) => (
                      <Section key={site.id} header={site.name}>
                        {siteDevices.map((device) => (
                          <KioskRow
                            key={device.id}
                            deviceId={device.id}
                            deviceName={device.name}
                            place={{
                              organizationName: context.membership.organizationName,
                              siteName: site.name,
                            }}
                            subtitle={lastSeen(device)}
                            statusLabel={deviceStatus(device, site.active, now)}
                            active={device.status === "active"}
                            siteActive={site.active}
                            paused={isPaused(device, now)}
                            display={displayOf(device)}
                            displayAction={setKioskDisplayAction}
                            pairUrl={pairUrl}
                            newCodeAction={newPairingCodeAction}
                            unpauseAction={unpauseKioskAction}
                            revokeAction={revokeKioskAction}
                          />
                        ))}
                      </Section>
                    ))}
                  </div>
                </>
              )}
            </ListResults>
          </ListNav>
        )}
      </div>
    </PageContent>
  );
}
