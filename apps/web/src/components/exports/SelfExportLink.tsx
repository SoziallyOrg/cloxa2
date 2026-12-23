import { Download } from "lucide-react";

import { t } from "@cloxa/i18n";

import { nowMs } from "@/lib/clock/now";
import { recentMonths } from "@/lib/exports/brussels";

import { buttonClassName } from "../ui/Button";
import { Select } from "../ui/Select";

const MONTHS_SHOWN = 12;

const MONTH_LABEL = new Intl.DateTimeFormat("nl-BE", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

function monthLabel(month: string): string {
  const [year = 0, monthNumber = 1] = month.split("-").map(Number);
  return MONTH_LABEL.format(new Date(Date.UTC(year, monthNumber - 1, 1)));
}

/**
 * "Download mijn uren (voor Excel)" for a chosen month: the month and one
 * button. A plain GET form, so it works without JavaScript; the route checks
 * the session and audits.
 */
export function SelfExportLink({ heading }: { heading: string }) {
  const months = recentMonths(nowMs(), MONTHS_SHOWN);

  return (
    // By its own width: it can be one narrow column of the page.
    <section className="@container flex min-w-0 flex-col gap-3">
      <h2 className="px-1 text-title-3">{heading}</h2>
      <form
        action="/app/uren/export"
        method="get"
        className="flex flex-col gap-4 rounded-card bg-card p-4 shadow-card @xl:flex-row @xl:items-end"
      >
        <div className="flex flex-col gap-1 @xl:w-60">
          <label
            htmlFor="self-export-month"
            className="text-subhead font-semibold text-ink-2"
          >
            {t("exports.selfMonthLabel")}
          </label>
          <Select
            variant="toolbar"
            id="self-export-month"
            name="maand"
            defaultValue={months[0]}
          >
            {months.map((month) => (
              <option key={month} value={month}>
                {monthLabel(month)}
              </option>
            ))}
          </Select>
        </div>
        <button type="submit" className={buttonClassName("secondary", "sm")}>
          <Download aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
          {t("exports.selfDownload")}
        </button>
      </form>
    </section>
  );
}
