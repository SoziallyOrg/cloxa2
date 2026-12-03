"use client";

import { t } from "@cloxa/i18n";

/**
 * Last resort when the root layout itself fails. It replaces the layout, so it
 * brings its own document and, deliberately, no styling: global CSS is not
 * loaded here and the CSP forbids inline style attributes.
 */
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="nl-BE">
      <body>
        <main role="alert">
          <h1>{t("errors.genericTitle")}</h1>
          <p>{t("errors.genericBody")}</p>
          <button type="button" onClick={() => retry()}>
            {t("errors.retry")}
          </button>
        </main>
      </body>
    </html>
  );
}
