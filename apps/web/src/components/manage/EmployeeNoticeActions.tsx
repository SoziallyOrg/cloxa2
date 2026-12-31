"use client";

import { useState } from "react";

import { t } from "@cloxa/i18n";

import { Button } from "@/components/ui/Button";

/** Copy the plain text and print (or save as pdf) the notice. */
export function EmployeeNoticeActions({ text }: { text: string }) {
  const [message, setMessage] = useState<string | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setMessage(t("employeeNotice.copied"));
    } catch {
      setMessage(t("employeeNotice.copyFailed"));
    }
  }

  return (
    <div className="flex flex-col gap-3 print:hidden">
      <div className="flex flex-wrap gap-3">
        <Button type="button" variant="secondary" onClick={copy}>
          {t("employeeNotice.copy")}
        </Button>
        <Button type="button" variant="secondary" onClick={() => window.print()}>
          {t("employeeNotice.print")}
        </Button>
      </div>
      <p role="status" className="text-subhead text-ink-2">
        {message}
      </p>
    </div>
  );
}
