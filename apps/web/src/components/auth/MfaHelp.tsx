import Link from "next/link";

import { t } from "@cloxa/i18n";

import type { Role } from "@/lib/auth/routing";

export interface MfaHelpProps {
  role: Role;
}

/**
 * Folded help for a lost or replaced phone. There is no in-app reset: an
 * owner contacts Cloxa (operator reset after an identity check), everyone
 * else goes through their owner. Closed by default so the code field stays
 * the one obvious action.
 */
export function MfaHelp({ role }: MfaHelpProps) {
  const owner = role === "owner";
  return (
    <details className="group rounded-control bg-fill px-4">
      <summary className="focus-ring flex min-h-touch-target cursor-pointer list-none items-center justify-between gap-4 rounded-control py-3 text-headline [&::-webkit-details-marker]:hidden">
        {t("mfa.help.title")}
        <span
          aria-hidden="true"
          className="text-title-3 text-ink-2 transition-transform group-open:rotate-45 after:content-['+']"
        />
      </summary>
      <div className="flex flex-col gap-3 pb-4 text-body text-ink-2">
        <p>{t("mfa.help.newPhone")}</p>
        <p>{owner ? t("mfa.help.lostOwner") : t("mfa.help.lostAskOwner")}</p>
        {owner ? (
          <Link
            href="/privacy#contact"
            className="focus-ring inline-flex min-h-touch-target items-center self-start rounded-sm font-semibold text-ink underline"
          >
            {t("mfa.help.contactLink")}
          </Link>
        ) : null}
      </div>
    </details>
  );
}
