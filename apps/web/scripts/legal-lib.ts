/**
 * Whether the legal pages are ready for a public release. Pure; see legal-check.ts.
 * Runs on Node's built-in TypeScript support: erasable syntax only.
 */
import {
  filledCompany,
  TO_FILL,
  type CompanyDetails,
  type LegalDocument,
  type LegalStatus,
} from "../../../packages/i18n/src/legal.ts";

/** The addresses customers use: never open for concept texts, whatever the switch says. */
const PUBLIC_HOSTS = ["cloxa.app", "www.cloxa.app"];

/** What still has to be done before the texts may go live; empty when they are ready. */
export function legalGaps(input: {
  status: LegalStatus;
  company: CompanyDetails;
  documents: readonly LegalDocument[];
}): string[] {
  const gaps: string[] = [];
  if (input.status !== "final") {
    gaps.push(
      `LEGAL_STATUS is "${input.status}": a lawyer has to check the texts first`,
    );
  }
  if (filledCompany(input.company) === null) {
    gaps.push(
      "COMPANY: name, KBO number, legal form, address or e-mail address is missing",
    );
  }
  for (const document of input.documents) {
    const open = JSON.stringify(document).split(TO_FILL).length - 1;
    if (open > 0) gaps.push(`${document.title}: ${open}x ${TO_FILL}`);
  }
  return gaps;
}

/**
 * Whether the switch for a closed preview counts. Only for another address than the
 * public one; an unknown address counts as public.
 */
export function closedPreviewAllowed(
  asked: boolean,
  siteUrl: string | undefined,
): boolean {
  if (!asked || !siteUrl) return false;
  try {
    return !PUBLIC_HOSTS.includes(new URL(siteUrl).hostname);
  } catch {
    return false;
  }
}
