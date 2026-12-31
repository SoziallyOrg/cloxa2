"use client";

import { useId } from "react";

import { t } from "@cloxa/i18n";

import { useListNav } from "../ui/ListToolbar";
import { Select } from "../ui/Select";

export interface SiteFilterOption {
  readonly id: string;
  readonly name: string;
}

/**
 * The site shown on Vandaag, next to the page actions: the same select box as
 * every other list filter (`?site=`, inside the page's `ListNav`). Only
 * rendered when there is more than one visible site.
 */
export function SiteFilter({ sites }: { sites: readonly SiteFilterOption[] }) {
  const id = useId();
  const { values, navigate } = useListNav();

  return (
    <>
      <label htmlFor={id} className="sr-only">
        {t("manage.siteFilterLabel")}
      </label>
      <Select
        variant="toolbar"
        id={id}
        className="w-48 md:w-60"
        value={sites.find((site) => site.id === values.site)?.id ?? ""}
        onChange={(event) => navigate({ site: event.target.value || null })}
      >
        <option value="">{t("manage.siteFilterAll")}</option>
        {sites.map((site) => (
          <option key={site.id} value={site.id}>
            {site.name}
          </option>
        ))}
      </Select>
    </>
  );
}
