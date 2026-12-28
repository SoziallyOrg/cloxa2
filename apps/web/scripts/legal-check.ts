/**
 * Stops a release while the legal texts are a concept or company details are missing.
 * Runs in the deploy workflow, before anything is built.
 *
 *   node scripts/legal-check.ts
 *
 * `CLOSED_PREVIEW=true` lets them through, only when CLOXA_SITE_URL is not cloxa.app.
 */
import {
  COMPANY,
  dpaDocument,
  LEGAL_STATUS,
  privacyDocument,
  termsDocument,
} from "../../../packages/i18n/src/legal.ts";
import { closedPreviewAllowed, legalGaps } from "./legal-lib.ts";

const gaps = legalGaps({
  status: LEGAL_STATUS,
  company: COMPANY,
  documents: [privacyDocument, termsDocument, dpaDocument],
});
const asked = process.env["CLOSED_PREVIEW"] === "true";

if (gaps.length === 0) {
  console.log("Legal texts are final and complete.");
} else {
  for (const gap of gaps) console.log(`- ${gap}`);
  if (closedPreviewAllowed(asked, process.env["CLOXA_SITE_URL"])) {
    console.log("::warning::Legal texts are not ready; allowed for a closed preview.");
  } else {
    console.log(
      "::error file=packages/i18n/src/legal.ts::The legal texts are not ready for the public (see the list above). Release stopped, nothing was changed. See docs/deploy.md section 9.",
    );
    if (asked) {
      console.log("The closed preview switch does not work for cloxa.app itself.");
    }
    process.exitCode = 1;
  }
}
