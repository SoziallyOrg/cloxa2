"use client";

import { useState, useTransition } from "react";
import { Building2 } from "lucide-react";

import type { CatalogKey } from "@cloxa/i18n";

import { ErrorNotice } from "@/components/ui/ActionError";
import { Row, Section } from "@/components/ui/List";
import { callAction, NO_CONNECTION_KEY } from "@/lib/actions/call";
import { chooseOrganization } from "@/lib/auth/actions/session";
import { serverReachable } from "@/lib/net/refresh";
import { clearShellCache } from "@/lib/offline/browser";

export interface ChooseOrgItem {
  id: string;
  organizationId: string;
  name: string;
  /** The role, plus "Nu gekozen" for the organization that is open now. */
  subtitle: string | undefined;
}

/**
 * The chooser's organization rows. Pressing one clears the cached app shell
 * first (as signing out does), so an offline open of /app can't show the other
 * organization's screen; the session itself, MFA included, carries over.
 * Without a connection nothing is cleared: that saved screen is all there is. All
 * rows lock while the choice is on its way, so a second tap can't double-submit.
 */
export function ChooseOrgRows({
  items,
  header,
}: {
  items: readonly ChooseOrgItem[];
  header?: string;
}) {
  const [pending, startTransition] = useTransition();
  const [chosen, setChosen] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);

  function choose(item: ChooseOrgItem) {
    if (pending) return;
    setChosen(item.id);
    setErrorKey(null);
    startTransition(async () => {
      if (!(await serverReachable())) {
        setErrorKey(NO_CONNECTION_KEY);
        return;
      }
      await clearShellCache();
      const formData = new FormData();
      formData.set("organizationId", item.organizationId);
      // The action redirects; `callAction` lets that pass.
      const result = await callAction(
        () => chooseOrganization(formData),
        "chooseOrg.answerError",
      );
      if (!result.ok) setErrorKey(result.errorKey);
    });
  }

  return (
    <>
      {errorKey ? <ErrorNotice errorKey={errorKey} /> : null}
      <Section {...(header ? { header } : {})}>
        {items.map((item) => (
          <Row
            key={item.id}
            icon={Building2}
            title={item.name}
            subtitle={item.subtitle}
            chevron
            disabled={pending}
            aria-busy={pending && chosen === item.id ? true : undefined}
            onClick={() => choose(item)}
          />
        ))}
      </Section>
    </>
  );
}
