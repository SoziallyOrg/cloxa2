"use client";

import { catchError, type ErrorInfo } from "next/error";

import { t } from "@cloxa/i18n";

import { Button } from "./Button";

/**
 * Around one block of a page that loads after the rest: when it fails, that
 * block says so and can be tried again, and the page around it stays.
 */
function PartFailed(_props: Record<string, unknown>, { retry }: ErrorInfo) {
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-3 rounded-card border border-line p-4"
    >
      <p className="text-body text-ink-2">{t("errors.partFailed")}</p>
      <Button variant="secondary" size="sm" onClick={() => retry()}>
        {t("errors.retry")}
      </Button>
    </div>
  );
}

export const PartBoundary = catchError(PartFailed);
