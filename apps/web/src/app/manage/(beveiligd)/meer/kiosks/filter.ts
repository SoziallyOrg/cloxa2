/**
 * The tablets the list shows: of one location or all, and by status. No value
 * for `show` is the default, the tablets still in use (paused ones too). Pure.
 */
export function shownDevices<Device extends { site_id: string; status: string }>(
  devices: readonly Device[],
  siteId: string | null,
  show: string | null,
): Device[] {
  return devices.filter(
    (device) =>
      (siteId === null || device.site_id === siteId) &&
      (show === "alle" || (device.status === "active") === (show !== "ingetrokken")),
  );
}
