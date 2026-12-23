"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { t, type CatalogKey } from "@cloxa/i18n";

import { callAction } from "@/lib/actions/call";

import { ReloadIfUpdated } from "../ui/ActionError";
import { cx } from "../ui/cx";
import { Row } from "../ui/List";
import { CARD } from "../ui/page-columns";
import type { ModuleActionResult } from "./ModuleSwitchCard";

export interface ConfigChoiceView {
  readonly key: string;
  readonly label: CatalogKey;
  readonly footer?: CatalogKey;
  readonly options: readonly {
    readonly value: string;
    readonly label: CatalogKey;
    readonly detail?: CatalogKey;
  }[];
}

export interface ModuleConfigChoicesProps {
  choices: readonly ConfigChoiceView[];
  initial: Readonly<Record<string, string>>;
  action: (values: Record<string, string>) => Promise<ModuleActionResult>;
}

/**
 * A module's settings, one card each, as choice rows with the current one marked: a tap
 * saves right away, and the mark moves back if that fails.
 */
export function ModuleConfigChoices({
  choices,
  initial,
  action,
}: ModuleConfigChoicesProps) {
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>({ ...initial });
  const [status, setStatus] = useState<{
    key: string;
    errorKey: CatalogKey | null;
  } | null>(null);
  const [pending, startTransition] = useTransition();

  function choose(key: string, value: string) {
    if (pending || values[key] === value) return;
    const previous = values;
    const next = { ...values, [key]: value };
    setValues(next);
    setStatus(null);
    startTransition(async () => {
      const call = await callAction(() => action(next), "modules.errorGeneric");
      const result = call.ok ? call.value : call;
      if (!result.ok) {
        setValues(previous);
        setStatus({ key, errorKey: result.errorKey ?? "modules.errorGeneric" });
        return;
      }
      setStatus({ key, errorKey: null });
      router.refresh();
    });
  }

  return choices.map((choice) => {
    const mine = status?.key === choice.key ? status : null;
    const headingId = `module-keuze-${choice.key}`;
    return (
      <section
        key={choice.key}
        aria-labelledby={headingId}
        className={cx(CARD, "flex min-w-0 flex-col gap-3")}
      >
        <div className="flex flex-col gap-1">
          <h2 id={headingId} className="text-body font-bold">
            {t(choice.label)}
          </h2>
          {choice.footer ? (
            <p className="text-subhead text-ink-2">{t(choice.footer)}</p>
          ) : null}
        </div>
        <ul className="-mx-5 border-y border-line sm:mx-0 [&>li~li]:border-t [&>li~li]:border-line">
          {choice.options.map((option) => (
            <Row
              key={option.value}
              title={t(option.label)}
              value={option.detail ? t(option.detail) : undefined}
              checked={values[choice.key] === option.value}
              aria-pressed={values[choice.key] === option.value}
              onClick={() => choose(choice.key, option.value)}
            />
          ))}
        </ul>
        {mine?.errorKey ? (
          <div className="flex flex-col items-start gap-2 text-subhead">
            <p role="alert" className="font-semibold text-danger">
              {t(mine.errorKey)}
            </p>
            <ReloadIfUpdated errorKey={mine.errorKey} />
          </div>
        ) : (
          <span role="status" className="min-h-[21px] text-subhead text-ink-2">
            {pending ? t("modules.saving") : mine ? t("modules.saved") : null}
          </span>
        )}
      </section>
    );
  });
}
