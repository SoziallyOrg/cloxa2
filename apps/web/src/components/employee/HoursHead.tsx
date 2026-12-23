import { t } from "@cloxa/i18n";

import { cx } from "../ui/cx";
import { HOURS_STATUS_CELL, HOURS_TABLE_COLUMNS } from "./hours-layout";

const CELL = "text-caption font-bold tracking-wide text-ink-2 uppercase";

/** The column names above the day table; the skeleton draws the same ones. */
export function HoursHead() {
  return (
    <div
      aria-hidden="true"
      className={cx("hidden gap-x-3 px-4 pb-2 @[43.5rem]:grid", HOURS_TABLE_COLUMNS)}
    >
      <span className={CELL}>{t("hours.colDay")}</span>
      <span className={CELL}>{t("hours.colStart")}</span>
      <span className={CELL}>{t("hours.colEnd")}</span>
      <span className={CELL}>{t("hours.colPause")}</span>
      <span className={CELL}>{t("hours.colWorked")}</span>
      <span className={CELL}>{t("hours.colPlanned")}</span>
      <span className={cx(CELL, HOURS_STATUS_CELL)}>{t("hours.colStatus")}</span>
      {/* "Bekijken" needs no column name. */}
      <span />
    </div>
  );
}
