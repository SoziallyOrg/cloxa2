"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";

import { t, type CatalogKey } from "@cloxa/i18n";

import { callAction } from "@/lib/actions/call";

import { ReloadIfUpdated } from "../ui/ActionError";
import { cx } from "../ui/cx";
import { CARD } from "../ui/page-columns";
import { Switch } from "../ui/Switch";

export interface ModuleActionResult {
  readonly ok: boolean;
  readonly errorKey?: CatalogKey;
}

export interface ModuleSwitchCardProps {
  moduleId: string;
  /** The module's name. */
  label: string;
  /** What it does, in one or two sentences under the heading. */
  description: string;
  enabled: boolean;
  action: (enabled: boolean) => Promise<ModuleActionResult>;
  /** The module's settings, if it has any. */
  children?: ReactNode;
}

/**
 * One module as a card: its name, one sentence and the switch. The switch moves at
 * once; it moves back, with the reason in the card, when saving fails. One change at a
 * time: a second tap while saving does nothing (not disabled, which would make the
 * switch fade and come back at every tap). "Opgeslagen." comes on the last line, which is
 * always there, so nothing moves. Everything there is to know or choose is in the card:
 * no page behind it.
 */
export function ModuleSwitchCard({
  moduleId,
  label,
  description,
  enabled,
  action,
  children,
}: ModuleSwitchCardProps) {
  const router = useRouter();
  const [on, setOn] = useState(enabled);
  const [prevEnabled, setPrevEnabled] = useState(enabled);
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();

  // A refresh brings the stored state: follow it.
  if (enabled !== prevEnabled) {
    setPrevEnabled(enabled);
    setOn(enabled);
  }

  function change(next: boolean) {
    if (pending) return;
    setOn(next);
    setErrorKey(null);
    setSaved(false);
    startTransition(async () => {
      const call = await callAction(() => action(next), "modules.errorGeneric");
      const result = call.ok ? call.value : call;
      if (!result.ok) {
        setOn(!next);
        setErrorKey(result.errorKey ?? "modules.errorGeneric");
        return;
      }
      setSaved(true);
      router.refresh();
    });
  }

  return (
    <section
      data-testid={`module-switch-${moduleId}`}
      className={cx(CARD, "@container flex min-w-0 flex-col gap-3")}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-body font-bold break-words">{label}</h2>
          <p className="text-subhead break-words text-ink-2">{description}</p>
        </div>
        <Switch
          label={t("modules.switchLabel", { module: label })}
          checked={on}
          onCheckedChange={change}
        />
      </div>
      {errorKey ? (
        <div className="flex flex-col items-start gap-2 text-subhead">
          <p role="alert" className="font-semibold text-danger">
            {t(errorKey)}
          </p>
          <ReloadIfUpdated errorKey={errorKey} />
        </div>
      ) : null}
      {children}
      {/* Always there, so nothing moves when it speaks. */}
      <span
        role="status"
        className="mt-auto -mb-2 min-h-[21px] text-subhead text-ink-2"
      >
        {pending ? t("modules.saving") : saved ? t("modules.saved") : null}
      </span>
    </section>
  );
}
