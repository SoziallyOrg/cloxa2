"use client";

import { t, type CatalogKey } from "@cloxa/i18n";

import { STATUTE_OPTIONS } from "@/lib/manage/labels";

import { Field } from "../ui/Field";
import { Select } from "../ui/Select";

export interface StatuteSelectProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  error?: string;
}

/** The statute choice shared by "Medewerker zonder e-mail" and "Statuut wijzigen". */
export function StatuteSelect({
  id,
  value,
  onChange,
  hint,
  error,
}: StatuteSelectProps) {
  return (
    <Field
      id={id}
      label={t("manageTeam.statuteLabel")}
      {...(hint ? { hint } : {})}
      {...(error ? { error } : {})}
    >
      <Select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
        {STATUTE_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {t(option.labelKey satisfies CatalogKey)}
          </option>
        ))}
      </Select>
    </Field>
  );
}
