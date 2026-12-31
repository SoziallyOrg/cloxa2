"use client";

import { t } from "@cloxa/i18n";

import { ListItem, Section } from "../ui/List";

export interface SitePickerSite {
  readonly id: string;
  readonly name: string;
}

export interface SitePickerProps {
  /** Prefix for the checkbox ids, unique on the page. */
  id: string;
  sites: readonly SitePickerSite[];
  selected: readonly string[];
  onToggle: (siteId: string) => void;
  /** Under the legend: what the choice means. */
  hint?: string;
  /** Under the list, when nothing is chosen yet. */
  error?: string;
}

/** The sites a person clocks at, as large checkboxes in one white card. */
export function SitePicker({
  id,
  sites,
  selected,
  onToggle,
  hint,
  error,
}: SitePickerProps) {
  return (
    <fieldset className="flex flex-col">
      <legend className="pb-2 text-body font-semibold">
        {t("manageTeam.sitesLabel")}
      </legend>
      {hint ? <p className="pb-2 text-subhead text-ink-2">{hint}</p> : null}
      <Section>
        {sites.map((site) => (
          <ListItem key={site.id} className="py-0">
            <label
              htmlFor={`${id}-${site.id}`}
              className="flex min-h-row cursor-pointer items-center gap-3 text-body"
            >
              <input
                id={`${id}-${site.id}`}
                type="checkbox"
                className="size-5 shrink-0 accent-ink"
                checked={selected.includes(site.id)}
                onChange={() => onToggle(site.id)}
              />
              <span className="min-w-0 truncate">{site.name}</span>
            </label>
          </ListItem>
        ))}
      </Section>
      {error ? (
        <p role="alert" className="pt-2 text-subhead text-danger">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
