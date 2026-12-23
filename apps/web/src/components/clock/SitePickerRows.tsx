"use client";

import { useState, useTransition } from "react";
import { MapPin } from "lucide-react";

import { t, type CatalogKey } from "@cloxa/i18n";

import { callAction } from "@/lib/actions/call";

import { ErrorNotice } from "../ui/ActionError";
import { ActivityIndicator } from "../ui/ActivityIndicator";
import { List, Row, Section } from "../ui/List";
import type { SitePickerProps } from "./SitePicker";

/**
 * The picker's rows. A press shows at once which site is on its way, and all
 * rows lock meanwhile, so a second tap can't send another choice.
 */
export function SitePickerRows({
  sites,
  currentSiteId,
  action,
}: Required<SitePickerProps>) {
  const [pending, startTransition] = useTransition();
  const [chosen, setChosen] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);
  const changing = currentSiteId !== null;
  const marked = pending ? chosen : currentSiteId;

  function choose(siteId: string) {
    if (pending) return;
    setChosen(siteId);
    setErrorKey(null);
    startTransition(async () => {
      const formData = new FormData();
      formData.set("siteId", siteId);
      const call = await callAction(async () => {
        await action(formData);
      }, "clockErrors.generic");
      if (!call.ok) setErrorKey(call.errorKey);
    });
  }

  return (
    <List className="pb-10">
      {errorKey ? (
        <ErrorNotice errorKey={errorKey} onDismiss={() => setErrorKey(null)} />
      ) : null}
      <Section footer={t(changing ? "sitePicker.changeIntro" : "sitePicker.intro")}>
        {sites.map((site) => {
          const busy = pending && chosen === site.id;
          return (
            <Row
              key={site.id}
              icon={MapPin}
              title={site.name}
              subtitle={site.id === currentSiteId ? t("sitePicker.current") : undefined}
              checked={changing ? site.id === marked : undefined}
              chevron={!changing && !busy}
              value={
                busy ? (
                  <>
                    <ActivityIndicator size="sm" />
                    <span className="sr-only">{t("common.loading")}</span>
                  </>
                ) : undefined
              }
              disabled={pending}
              aria-busy={busy || undefined}
              onClick={() => choose(site.id)}
            />
          );
        })}
      </Section>
    </List>
  );
}
