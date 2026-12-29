import { brusselsDayKey } from "@cloxa/domain";
import { formatBrusselsDate, formatBrusselsTime, t } from "@cloxa/i18n";

import { cx } from "../ui/cx";

export interface OfflineBannerProps {
  /** Clock actions are kept on the device and sent later (ADR 006). */
  queueing: boolean;
  /** The browser does have a network: Cloxa itself gives no answer. */
  silent?: boolean;
  /** When the server last said how things stand: this can be a saved screen. */
  updatedAt: number;
  now: number;
}

/**
 * Shown whenever the client detects it has no connection. Calm when clocking
 * still works (kept on the device); orange when it doesn't.
 */
export function OfflineBanner({
  queueing,
  silent = false,
  updatedAt,
  now,
}: OfflineBannerProps) {
  const time = formatBrusselsTime(new Date(updatedAt));
  return (
    <div
      role="status"
      className="flex items-start gap-3 rounded-control bg-card px-4 py-3.5 shadow-card"
    >
      <span
        aria-hidden="true"
        className={cx(
          "mt-1.5 size-3 shrink-0 rounded-full ring-[3px]",
          queueing ? "bg-ink-3 ring-ink-3/20" : "bg-attention ring-attention/20",
        )}
      />
      <p className="text-subhead text-ink">
        {t(
          !queueing
            ? "offline.bannerUnsupported"
            : silent
              ? "offline.bannerSilent"
              : "offline.banner",
        )}{" "}
        {brusselsDayKey(updatedAt) === brusselsDayKey(now)
          ? t("offline.updatedAt", { time })
          : t("offline.updatedOn", {
              date: formatBrusselsDate(new Date(updatedAt)),
              time,
            })}
      </p>
    </div>
  );
}
