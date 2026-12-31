/**
 * Choices and bounds that forms show in the browser, apart from the schemas in
 * ./rpc: client code imports "@cloxa/db/limits" and does not pull zod and every
 * input schema into the page.
 */

/** Pilot request form (ADR 009). */
export const PILOT_EMPLOYEE_RANGES = ["1-9", "10-49", "50-249", "250+"] as const;
export const PILOT_SECTORS = [
  "horeca",
  "bouw",
  "schoonmaak",
  "handel",
  "zorg",
  "industrie",
  "diensten",
  "interim",
  "andere",
] as const;

/** Org setting bounds, mirrored from `private.update_org_settings`. */
export const ORG_SETTING_BOUNDS = {
  retentionYears: { min: 5, max: 10 },
  offlineMaxSkewMinutes: { min: 1, max: 4320 },
  correctionMaxAgeDays: { min: 1, max: 365 },
} as const;

/** How far back a last day in service may lie, mirrored from `private.offboard_employee`. */
export const MAX_LAST_DAY_AGE_DAYS = 366;

/**
 * Correction window (days) when `correction_max_age_days` was never set,
 * mirrored from `private.correction_max_age_days`.
 */
export const DEFAULT_CORRECTION_MAX_AGE_DAYS = 60;
