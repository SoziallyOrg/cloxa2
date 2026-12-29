import { t } from "@cloxa/i18n";

export interface PairingCodeCardProps {
  deviceName: string;
  /** `ABCD-2345`. */
  code: string;
  /** Brussels wall time, e.g. `14:10`. */
  expiresAt: string;
  /** Absolute `/kiosk/koppelen` URL of this Cloxa. */
  pairUrl: string;
  /** A new code for an existing kiosk: pairing it elsewhere stops the current tablet. */
  replacesTablet?: boolean;
}

/** The one-time code, huge and monospaced: readable from across the counter. */
export function PairingCodeCard({
  deviceName,
  code,
  expiresAt,
  pairUrl,
  replacesTablet = false,
}: PairingCodeCardProps) {
  return (
    <div role="status" className="flex flex-col items-center gap-4 py-2 text-center">
      <p className="text-body text-ink-2">
        {t("manageKiosks.codeHeading", { name: deviceName })}
      </p>
      {/* Sized by the panel or dialog it is in, so the code never breaks in two. */}
      <div className="@container w-full">
        <p
          data-testid="pairing-code"
          className="font-mono text-[length:clamp(2rem,14cqw,3.5rem)] leading-tight font-medium tracking-[0.12em] whitespace-nowrap"
        >
          {code}
        </p>
      </div>
      <p className="text-body break-words">
        {t("manageKiosks.codeInstruction", { url: pairUrl })}
      </p>
      <p className="text-subhead text-ink-2">
        {t("manageKiosks.codeExpires", { time: expiresAt })}
      </p>
      <p className="text-subhead text-ink-2">{t("manageKiosks.codeHomeScreen")}</p>
      {replacesTablet ? (
        <p className="text-body font-bold">{t("manageKiosks.newCodeWarning")}</p>
      ) : null}
    </div>
  );
}
