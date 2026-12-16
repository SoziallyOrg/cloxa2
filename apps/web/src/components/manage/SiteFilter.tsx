"use client";

import type { Route } from "next";
import { useRouter } from "next/navigation";
import { ChevronDown } from "lucide-react";

import { t } from "@cloxa/i18n";

export interface SiteFilterOption {
  readonly id: string;
  readonly name: string;
}

export interface SiteFilterProps {
  sites: readonly SiteFilterOption[];
  selectedSiteId: string | null;
  /** The page the choice stays on; the other query values are the page's own. */
  basePath?: "/manage" | "/manage/week";
  /** Query values to keep when the site changes (the week being looked at). */
  keep?: Readonly<Record<string, string>>;
}

/**
 * A quiet trailing bar control with the current site: a native `<select>`,
 * so the choice opens right under it (the phone's own picker on phones) and
 * needs no overlay of ours. Only rendered when there is more than one visible
 * site.
 */
export function SiteFilter({
  sites,
  selectedSiteId,
  basePath = "/manage",
  keep = {},
}: SiteFilterProps) {
  const router = useRouter();
  const hrefFor = (siteId: string | null) => {
    const query = new URLSearchParams(keep);
    if (siteId) query.set("site", siteId);
    return query.size > 0 ? `${basePath}?${query.toString()}` : basePath;
  };

  return (
    <label className="relative inline-flex h-bar-button max-w-[45vw] min-w-bar-button items-center rounded-control text-body text-ink pressable focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-forest md:max-w-xs">
      <span className="sr-only">{t("manage.siteFilterLabel")}</span>
      <select
        value={sites.find((site) => site.id === selectedSiteId)?.id ?? ""}
        onChange={(event) =>
          router.replace(hrefFor(event.target.value || null) as Route)
        }
        className="h-full w-full cursor-pointer appearance-none truncate rounded-control bg-transparent pr-7 pl-2 text-body focus:outline-none"
      >
        <option value="">{t("manage.siteFilterAll")}</option>
        {sites.map((site) => (
          <option key={site.id} value={site.id}>
            {site.name}
          </option>
        ))}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute right-1.5 size-4 shrink-0"
        strokeWidth={2.25}
      />
    </label>
  );
}
