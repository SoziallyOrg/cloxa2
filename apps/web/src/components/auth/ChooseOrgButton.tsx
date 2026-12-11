"use client";

import { useState, useTransition } from "react";
import { Building2 } from "lucide-react";

import { Row, Section } from "@/components/ui/List";
import { chooseOrganization } from "@/lib/auth/actions/session";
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
 * organization's screen; the session itself, MFA included, carries over. All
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

  function choose(item: ChooseOrgItem) {
    if (pending) return;
    setChosen(item.id);
    startTransition(async () => {
      await clearShellCache();
      const formData = new FormData();
      formData.set("organizationId", item.organizationId);
      await chooseOrganization(formData);
    });
  }

  return (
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
  );
}
