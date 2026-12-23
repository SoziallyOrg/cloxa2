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
  /** The card's heading where the page is already named after the module. */
  title?: string;
  /** One sentence under the heading. */
  summary?: string;
  enabled: boolean;
  action: (enabled: boolean) => Promise<ModuleActionResult>;
  /** The last line of the card: the link to the module's page, or a remark. */
  children?: ReactNode;
}

/**
 * One module as a card: its name, one sentence and the switch. The switch moves at
 * once; it moves back, with the reason in the card, when saving fails. One change at a
 * time: a second tap while saving does nothing (not disabled, which would make the
 * switch fade and come back at every tap). "Opgeslagen." comes on the last line, which is
 * always there, so nothing moves.
 */
export function ModuleSwitchCard({
  moduleId,
  label,
  title = label,
  summary,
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
          <h2 className="text-body font-bold break-words">{title}</h2>
          {summary ? (
            <p className="text-subhead break-words text-ink-2">{summary}</p>
          ) : null}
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
      <div className="mt-auto flex flex-wrap items-center justify-between gap-x-4">
        {children}
        {/* Its own line, always there, where it does not fit beside the link. */}
        <span
          role="status"
          className="-mb-2 min-h-[21px] w-full text-subhead text-ink-2 @sm:mb-0 @sm:w-auto"
        >
          {pending ? t("modules.saving") : saved ? t("modules.saved") : null}
        </span>
      </div>
    </section>
  );
}
