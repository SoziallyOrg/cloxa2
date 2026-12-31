"use server";

import { verifyChains } from "@cloxa/db";
import { formatBrusselsTime, type CatalogKey } from "@cloxa/i18n";

import { requireManager } from "@/lib/auth/context";
import {
  brokenChains,
  mapVerifyChainsError,
  toVerifyChainsResult,
  type VerifyChainsResult,
} from "@/lib/audit/verify";
import { reportOpsFailure } from "@/lib/monitoring/report";
import { LONG_CALL_TIMEOUT_MS } from "@/lib/supabase/fetch";
import { createClient } from "@/lib/supabase/server";

export interface VerifyChainsActionResult {
  readonly ok: boolean;
  readonly errorKey?: CatalogKey;
  readonly result?: VerifyChainsResult;
  /** Brussels wall time of the check, shown in the success message. */
  readonly checkedAt?: string;
}

/**
 * Owner only; the RPC checks again (`42501` when it isn't). `/manage/**`
 * already requires fresh MFA before this action can run at all.
 */
export async function verifyChainsAction(): Promise<VerifyChainsActionResult> {
  const context = await requireManager();
  if (context.membership.role !== "owner") {
    return { ok: false, errorKey: "audit.verifyOwnerOnly" };
  }

  const supabase = await createClient({ timeoutMs: LONG_CALL_TIMEOUT_MS });
  let result: VerifyChainsResult;
  try {
    const row = await verifyChains(supabase, {
      organizationId: context.membership.organizationId,
    });
    result = toVerifyChainsResult(row);
  } catch (error) {
    return { ok: false, errorKey: mapVerifyChainsError(error) };
  }

  // A broken chain is for the operator too: HQ gets which chain, never an id.
  for (const chain of brokenChains(result)) {
    console.error("integrity_chain_broken", chain);
    void reportOpsFailure("chain_integrity", chain);
  }
  return { ok: true, result, checkedAt: formatBrusselsTime(new Date()) };
}
