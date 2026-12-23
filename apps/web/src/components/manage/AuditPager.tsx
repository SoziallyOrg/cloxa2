"use client";

import Link from "next/link";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { t } from "@cloxa/i18n";

import { buttonClassName } from "../ui/Button";

export interface AuditPagerProps {
  /** True once the viewer has moved past the first page. */
  hasPrevious: boolean;
  /** Absolute path + query for the next page, or null on the last page. */
  nextHref: string | null;
}

/** "Vorige" goes back in browser history (each page is its own URL); "Volgende" navigates. */
export function AuditPager({ hasPrevious, nextHref }: AuditPagerProps) {
  const router = useRouter();

  if (!hasPrevious && !nextHref) return null;

  return (
    <nav aria-label={t("audit.pagesLabel")} className="flex flex-wrap gap-3">
      {hasPrevious ? (
        <button
          type="button"
          className={buttonClassName("secondary", "sm")}
          onClick={() => router.back()}
        >
          <ChevronLeft aria-hidden="true" className="size-5" strokeWidth={2.25} />
          {t("audit.previousPage")}
        </button>
      ) : null}
      {nextHref ? (
        <Link href={nextHref as Route} className={buttonClassName("secondary", "sm")}>
          {t("audit.nextPage")}
          <ChevronRight aria-hidden="true" className="size-5" strokeWidth={2.25} />
        </Link>
      ) : null}
    </nav>
  );
}
