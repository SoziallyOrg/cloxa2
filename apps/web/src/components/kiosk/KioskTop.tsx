import { formatBrusselsLongDay, formatBrusselsTime } from "@cloxa/i18n";

export interface KioskPlace {
  readonly organizationName: string;
  readonly siteName: string;
}

/** The tablet's top bar: whose tablet this is, and the time that will be recorded. */
export function KioskTop({
  organizationName,
  siteName,
  now,
}: KioskPlace & { now: Date }) {
  return (
    <header className="on-forest flex items-center justify-between gap-6 bg-forest px-6 py-5 text-white md:px-10">
      <div className="min-w-0">
        <p className="line-clamp-2 text-title-1 font-extrabold break-words">
          {organizationName}
        </p>
        <p className="truncate text-title-3 font-normal text-on-forest-2">{siteName}</p>
      </div>
      <div className="shrink-0 text-right">
        <p className="text-large-title tabular-nums">{formatBrusselsTime(now)}</p>
        <p className="hidden text-body text-on-forest-2 md:block">
          {formatBrusselsLongDay(now)}
        </p>
      </div>
    </header>
  );
}
