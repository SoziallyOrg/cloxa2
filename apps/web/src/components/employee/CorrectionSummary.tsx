import { t } from "@cloxa/i18n";

import {
  correctionChange,
  correctionFacts,
  type CorrectionFact,
} from "@/lib/corrections/summary";
import type {
  CorrectionFormState,
  CorrectionTargetOption,
} from "@/lib/corrections/form";

import { cx } from "../ui/cx";
import { CARD } from "../ui/page-columns";
import { ChangeTiles } from "./ChangeTiles";
import { WIZARD_SUMMARY } from "./correction-layout";

/** Label and answer on one line; an open question shows a dash. */
export function SummaryFacts({ facts }: { facts: readonly CorrectionFact[] }) {
  return (
    <dl className="flex flex-col [&>div~div]:border-t [&>div~div]:border-line">
      {facts.map(({ labelKey, value }) => (
        <div
          key={labelKey}
          className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 py-2.5"
        >
          <dt className="text-subhead leading-6 text-ink-2">{t(labelKey)}</dt>
          <dd
            className={cx("text-callout leading-6 break-words", !value && "text-ink-2")}
          >
            {value ?? t("common.none")}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * What the correction says so far. On a wide screen it stands beside every question; on
 * a phone only the last step shows it, as the check before sending.
 */
export function CorrectionSummary({
  state,
  targets,
  dayLabel,
  siteName,
  managerFor,
}: {
  state: CorrectionFormState;
  targets: readonly CorrectionTargetOption[];
  dayLabel: string | null;
  /** Where an added registration goes, when there is more than one site. */
  siteName: string | null | undefined;
  /** The employee a manager corrects; not set when employees ask for themselves. */
  managerFor: string | undefined;
}) {
  const manager = managerFor !== undefined;
  const review = state.step === 3;
  const change = correctionChange({ state, targets, manager });
  const title = manager
    ? t(review ? "manageCorrection.reviewTitle" : "manageCorrection.reviewSoFar")
    : t(review ? "correctionForm.summaryTitle" : "correctionForm.summarySoFar");

  return (
    <div className={cx(WIZARD_SUMMARY, !review && "hidden xl:block")}>
      <section
        aria-labelledby="correction-summary"
        className={cx(CARD, "flex flex-col gap-3")}
      >
        <h2 id="correction-summary" className="text-headline">
          {title}
        </h2>
        {change ? <ChangeTiles {...change} /> : null}
        <SummaryFacts
          facts={correctionFacts({ state, targets, dayLabel, siteName, manager })}
        />
        {managerFor !== undefined && review ? (
          <p className="text-subhead text-ink-2">
            {t("manageCorrection.savedNote", { name: managerFor })}
          </p>
        ) : null}
      </section>
    </div>
  );
}
