"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Minus, Plus } from "lucide-react";

import { ORG_SETTING_BOUNDS } from "@cloxa/db/limits";
import { t, type CatalogKey } from "@cloxa/i18n";

import { callAction } from "@/lib/actions/call";
import type { SettingsField, SettingsFormValues } from "@/lib/manage/settings-form";

import { ErrorNotice } from "../ui/ActionError";
import { Button } from "../ui/Button";
import { cx } from "../ui/cx";
import { Notice } from "../ui/Notice";
import { CARD, CARD_GRID } from "../ui/page-columns";
import { Switch } from "../ui/Switch";

export interface OrgSettingsFormProps {
  initial: SettingsFormValues;
  action: (input: unknown) => Promise<{
    readonly ok: boolean;
    readonly errorKey?: CatalogKey;
    readonly invalidFields?: readonly SettingsField[];
  }>;
}

type NumberField = Exclude<SettingsField, "offlineClocking">;

interface NumberSetting {
  field: NumberField;
  id: string;
  label: CatalogKey;
  unit: CatalogKey;
  hint: CatalogKey;
  step: number;
  bounds: { readonly min: number; readonly max: number };
}

const RETENTION: NumberSetting = {
  field: "retentionYears",
  id: "settings-retention",
  label: "orgSettings.retentionShort",
  unit: "orgSettings.retentionUnit",
  hint: "orgSettings.retentionHint",
  step: 1,
  bounds: ORG_SETTING_BOUNDS.retentionYears,
};
const SKEW: NumberSetting = {
  field: "offlineMaxSkewMinutes",
  id: "settings-skew",
  label: "orgSettings.skewShort",
  unit: "orgSettings.skewUnit",
  hint: "orgSettings.skewHint",
  step: 5,
  bounds: ORG_SETTING_BOUNDS.offlineMaxSkewMinutes,
};
const CORRECTION: NumberSetting = {
  field: "correctionMaxAgeDays",
  id: "settings-correction",
  label: "orgSettings.correctionShort",
  unit: "orgSettings.correctionUnit",
  hint: "orgSettings.correctionHint",
  step: 1,
  bounds: ORG_SETTING_BOUNDS.correctionMaxAgeDays,
};

// The two ends of one box with the number between them. The focus ring stays inside, or
// the neighbour would cover it.
const STEP_BUTTON =
  "focus-ring focus-ring-inside flex size-touch-target shrink-0 items-center justify-center text-ink transition-colors duration-(--duration-feedback) not-disabled:hover:bg-fill active:bg-pressed active:duration-0 disabled:cursor-not-allowed disabled:text-ink-3";

/**
 * The org settings, one card per subject; validated on the server
 * (`validateSettingsForm`) and in the database.
 */
export function OrgSettingsForm({ initial, action }: OrgSettingsFormProps) {
  const router = useRouter();
  const [values, setValues] = useState<Record<NumberField, string>>({
    retentionYears: String(initial.retentionYears),
    offlineMaxSkewMinutes: String(initial.offlineMaxSkewMinutes),
    correctionMaxAgeDays: String(initial.correctionMaxAgeDays),
  });
  const [offlineClocking, setOfflineClocking] = useState(initial.offlineClocking);
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);
  const [invalid, setInvalid] = useState<readonly SettingsField[]>([]);
  const [saved, setSaved] = useState(false);

  function set(field: NumberField, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    setSaved(false);
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setErrorKey(null);
    setInvalid([]);
    setSaved(false);
    const call = await callAction(
      () => action({ ...values, offlineClocking }),
      "orgSettings.errorGeneric",
    );
    setSubmitting(false);
    if (!call.ok) {
      setErrorKey(call.errorKey);
      return;
    }
    const result = call.value;
    if (!result.ok) {
      setInvalid(result.invalidFields ?? []);
      if (result.errorKey) setErrorKey(result.errorKey);
      return;
    }
    setSaved(true);
    router.refresh();
  }

  function numberSetting(setting: NumberSetting) {
    const { field, id, label, unit, hint, step, bounds } = setting;
    const error = invalid.includes(field)
      ? t("orgSettings.fieldInvalid", { min: bounds.min, max: bounds.max })
      : null;
    const current = Number.parseInt(values[field], 10);
    const stepTo = (delta: number) => {
      const base = Number.isFinite(current) ? current : bounds.min;
      set(field, String(Math.min(bounds.max, Math.max(bounds.min, base + delta))));
    };
    const name = t(label);

    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor={id} className="text-body font-bold">
            {name}
          </label>
          <p id={`${id}-hint`} className="text-subhead text-ink-2">
            {t(hint)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div
            className={cx(
              "flex rounded-control border bg-card",
              error ? "border-danger ring-1 ring-danger" : "border-field",
            )}
          >
            <button
              type="button"
              aria-label={t("orgSettings.decrease", { label: name })}
              disabled={Number.isFinite(current) && current <= bounds.min}
              onClick={() => stepTo(-step)}
              className={cx(STEP_BUTTON, "rounded-l-[inherit]")}
            >
              <Minus aria-hidden="true" className="size-5" strokeWidth={2} />
            </button>
            <input
              id={id}
              inputMode="numeric"
              value={values[field]}
              onChange={(event) => set(field, event.target.value.replace(/\D/g, ""))}
              aria-describedby={error ? `${id}-error ${id}-hint` : `${id}-hint`}
              aria-invalid={error ? true : undefined}
              className="min-h-touch-target w-16 border-x border-line bg-transparent text-center text-body text-ink tabular-nums focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-forest"
            />
            <button
              type="button"
              aria-label={t("orgSettings.increase", { label: name })}
              disabled={Number.isFinite(current) && current >= bounds.max}
              onClick={() => stepTo(step)}
              className={cx(STEP_BUTTON, "rounded-r-[inherit]")}
            >
              <Plus aria-hidden="true" className="size-5" strokeWidth={2} />
            </button>
          </div>
          <span className="text-body text-ink-2">{t(unit)}</span>
        </div>
        {error ? (
          <p
            id={`${id}-error`}
            role="alert"
            className="text-subhead font-semibold text-danger"
          >
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      className="flex flex-col gap-6"
      noValidate
    >
      <div className={CARD_GRID}>
        <section className={CARD}>{numberSetting(RETENTION)}</section>

        {/* The largest card: beside the other two where they stand two across. */}
        <section
          className={cx(CARD, "flex flex-col gap-4 lg:row-span-2 2xl:row-span-1")}
        >
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 flex-col gap-1">
              <h2 className="text-body font-bold">{t("orgSettings.offlineShort")}</h2>
              <p className="text-subhead text-ink-2">{t("orgSettings.offlineHint")}</p>
            </div>
            <Switch
              label={t("orgSettings.offlineLabel")}
              checked={offlineClocking}
              onCheckedChange={(next) => {
                setOfflineClocking(next);
                setSaved(false);
              }}
            />
          </div>
          {offlineClocking ? (
            <div className="border-t border-line pt-4">{numberSetting(SKEW)}</div>
          ) : null}
        </section>

        <section className={CARD}>{numberSetting(CORRECTION)}</section>
      </div>

      <div className="flex flex-col gap-4">
        {saved ? (
          <Notice tone="success" onDismiss={() => setSaved(false)}>
            {t("orgSettings.saved")}
          </Notice>
        ) : null}
        {errorKey ? (
          <ErrorNotice errorKey={errorKey} onDismiss={() => setErrorKey(null)} />
        ) : null}
        <div className="md:max-w-xs">
          <Button type="submit" wide loading={submitting}>
            {t("orgSettings.submit")}
          </Button>
        </div>
      </div>
    </form>
  );
}
