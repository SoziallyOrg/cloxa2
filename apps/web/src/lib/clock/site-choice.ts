import type { ShiftState } from "@cloxa/domain";

/**
 * Which site an employee clocks at, and when they may change it. Pure, so the
 * Klok page, the clock bar and `chooseSiteAction` follow the same rules.
 *
 * - One site: that one, nothing to choose.
 * - A shift is open: the open shift's site (from `my_status`), so "Stop werk"
 *   and breaks land where the shift started, whatever this browser's cookie
 *   says. Only when that site is no longer active or assigned does the
 *   cookie decide; otherwise the person could not clock out at all.
 * - Off: the chosen site (cookie), if it is still one of theirs.
 */
export interface ClockingSiteInput {
  /** The employee's active, assigned sites. */
  siteIds: readonly string[];
  state: ShiftState;
  /** `my_status().last_event_site_id`: the open shift's site while not off. */
  openShiftSiteId: string | null;
  /** The `cx_site` cookie, if any. */
  chosenSiteId: string | null;
}

export function clockingSiteId({
  siteIds,
  state,
  openShiftSiteId,
  chosenSiteId,
}: ClockingSiteInput): string | null {
  if (siteIds.length === 1) return siteIds[0]!;
  if (
    state !== "off" &&
    openShiftSiteId !== null &&
    siteIds.includes(openShiftSiteId)
  ) {
    return openShiftSiteId;
  }
  if (chosenSiteId !== null && siteIds.includes(chosenSiteId)) return chosenSiteId;
  return null;
}

export interface SiteChoiceInput {
  siteIds: readonly string[];
  state: ShiftState;
  openShiftSiteId: string | null;
  /** The site the employee picked. */
  siteId: string;
}

/**
 * Whether `chooseSiteAction` may store `siteId`. Never a switch mid-shift:
 * while a shift is open only its own site is accepted, unless that site is
 * gone (then `clockingSiteId` falls back to the choice, see above).
 */
export function canChooseSite({
  siteIds,
  state,
  openShiftSiteId,
  siteId,
}: SiteChoiceInput): boolean {
  if (!siteIds.includes(siteId)) return false;
  if (state === "off") return true;
  if (openShiftSiteId !== null && siteIds.includes(openShiftSiteId)) {
    return siteId === openShiftSiteId;
  }
  return true;
}

/** `/app?locatie=kiezen` opens the site picker on demand. */
export const SITE_PICKER_PARAM = "locatie";
export const SITE_PICKER_VALUE = "kiezen";

/** The picker on demand: only for more than one site, and only while off. */
export function canOpenSitePicker(siteCount: number, state: ShiftState): boolean {
  return siteCount > 1 && state === "off";
}
