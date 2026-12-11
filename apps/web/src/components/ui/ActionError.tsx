"use client";

import { t, type CatalogKey } from "@cloxa/i18n";

import { APP_UPDATED_KEY } from "@/lib/actions/call";

import { Button } from "./Button";
import { cx } from "./cx";
import { Notice } from "./Notice";

/**
 * Reloads the page on request. Only shown when Cloxa was updated while the
 * tab was open; /manage never reloads by itself, so nothing typed is lost
 * without the user choosing it.
 */
export function ReloadButton() {
  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      onClick={() => window.location.reload()}
    >
      {t("errors.reload")}
    </Button>
  );
}

/** The reload button, but only for the "Cloxa was updated" message. */
export function ReloadIfUpdated({ errorKey }: { errorKey: CatalogKey | null }) {
  return errorKey === APP_UPDATED_KEY ? <ReloadButton /> : null;
}

/** An error notice for a failed action call, with "Herlaad" after an update. */
export function ErrorNotice({
  errorKey,
  onDismiss,
}: {
  errorKey: CatalogKey;
  onDismiss?: () => void;
}) {
  return (
    <Notice
      tone="error"
      {...(onDismiss ? { onDismiss } : {})}
      {...(errorKey === APP_UPDATED_KEY ? { action: <ReloadButton /> } : {})}
    >
      {t(errorKey)}
    </Notice>
  );
}

/** A one-line error under a control, with "Herlaad" after an update. */
export function ErrorLine({
  errorKey,
  className,
}: {
  errorKey: CatalogKey;
  className?: string;
}) {
  return (
    <div className={cx("flex flex-col items-start gap-2", className)}>
      <p role="alert" className="text-subhead text-danger">
        {t(errorKey)}
      </p>
      <ReloadIfUpdated errorKey={errorKey} />
    </div>
  );
}
