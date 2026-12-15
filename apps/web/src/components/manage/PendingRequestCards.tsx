import Link from "next/link";
import type { Route } from "next";

import { t } from "@cloxa/i18n";

import { loadRequests } from "@/lib/manage/requests";
import type { createClient } from "@/lib/supabase/server";

import { buttonClassName } from "../ui/Button";
import { RequestCard } from "./RequestCard";

/**
 * The oldest open requests in Vandaag's panel. It owns its read, so the board
 * streams in first and this follows under its own Suspense; the count in the
 * tab and the empty state come from the cached pending count instead.
 */
export async function PendingRequestCards({
  supabase,
  organizationId,
  limit,
  total,
  approveAction,
  rejectAction,
}: {
  supabase: Awaited<ReturnType<typeof createClient>>;
  organizationId: string;
  limit: number;
  /** All open requests (the cached count): more than shown when the panel is capped. */
  total: number;
  approveAction: (formData: FormData) => Promise<void>;
  rejectAction: (formData: FormData) => Promise<void>;
}) {
  const requests = await loadRequests(supabase, organizationId, "pending", { limit });
  const all = Math.max(total, requests.length);
  return (
    <>
      {requests.map((request) => (
        <RequestCard
          key={request.id}
          request={request}
          surface="soft"
          approveAction={approveAction}
          rejectAction={rejectAction}
          returnTo="vandaag"
        />
      ))}
      {all > requests.length ? (
        <p className="text-subhead text-ink-2">
          {t("manageToday.requestsCapped", { shown: requests.length, total: all })}
        </p>
      ) : null}
      {requests.length > 0 ? (
        <Link
          href={"/manage/vragen" as Route}
          className={buttonClassName("plain", "md", true)}
        >
          {t("manageToday.allRequests")}
        </Link>
      ) : null}
    </>
  );
}
