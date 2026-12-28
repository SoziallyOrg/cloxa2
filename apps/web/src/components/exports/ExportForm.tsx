"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { formatBrusselsDate, t, type CatalogKey } from "@cloxa/i18n";

import { callAction } from "@/lib/actions/call";
import type { ExportFormInput } from "@/lib/exports/form";
import { isFilteredHere } from "@/lib/nav/address";

import { ErrorNotice } from "../ui/ActionError";
import { Button, buttonClassName } from "../ui/Button";
import { cx } from "../ui/cx";
import { Notice } from "../ui/Notice";
import { CARD } from "../ui/page-columns";
import { SegmentedControl } from "../ui/SegmentedControl";
import { Select } from "../ui/Select";
import { inputClassName } from "../ui/TextInput";
import { EXPORT_COLUMNS, EXPORT_DATES, EXPORT_SITES } from "./export-layout";

interface Period {
  readonly from: string;
  readonly to: string;
}

export interface ExportFormProps {
  sites: readonly { id: string; name: string }[];
  /** Interim agencies to export one of (ADR 008); empty hides the choice. */
  agencies?: readonly string[];
  quickPicks: { previousMonth: Period; thisMonth: Period };
  action: (input: ExportFormInput) => Promise<{
    ok: boolean;
    errorKey?: CatalogKey;
    toReview?: number;
  }>;
}

type Pick = "previous" | "this" | "custom";

const EXPORTS_PATH = "/manage/meer/exports";

// Noon UTC is the same calendar day in Brussels all year round.
const day = (key: string) =>
  key ? formatBrusselsDate(new Date(`${key}T12:00:00Z`)) : t("common.none");

const DATE_INPUT = cx(inputClassName, "tabular-nums");

/**
 * The period as quick picks (last month, this month, or your own dates) and
 * the sites; every visible site is ticked by default.
 */
export function ExportForm({
  sites,
  agencies = [],
  quickPicks,
  action,
}: ExportFormProps) {
  const router = useRouter();
  const [pick, setPick] = useState<Pick>("previous");
  const [from, setFrom] = useState(quickPicks.previousMonth.from);
  const [to, setTo] = useState(quickPicks.previousMonth.to);
  const [siteIds, setSiteIds] = useState<string[]>(sites.map((site) => site.id));
  const [agency, setAgency] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);
  const [done, setDone] = useState(false);
  const [toReview, setToReview] = useState(0);

  function choose(next: Pick) {
    setPick(next);
    setDone(false);
    const period =
      next === "previous"
        ? quickPicks.previousMonth
        : next === "this"
          ? quickPicks.thisMonth
          : null;
    if (period) {
      setFrom(period.from);
      setTo(period.to);
    }
  }

  function toggleSite(id: string) {
    setSiteIds((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setErrorKey(null);
    setDone(false);
    const call = await callAction(
      () =>
        action({
          from,
          to,
          siteIds,
          ...(agency ? { interimAgency: agency } : {}),
        }),
      "exports.errorGeneric",
    );
    setSubmitting(false);
    const result = call.ok ? call.value : call;
    if (!result.ok) {
      setErrorKey(result.errorKey ?? "exports.errorGeneric");
      return;
    }
    setDone(true);
    setToReview(("toReview" in result && result.toReview) || 0);
    // The history's filters could hide the new export: back to the plain list.
    if (isFilteredHere(EXPORTS_PATH)) router.replace(EXPORTS_PATH, { scroll: false });
    router.refresh();
  }

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      className={cx(CARD, "flex flex-col gap-6")}
    >
      <div className={EXPORT_COLUMNS}>
        <div className="flex min-w-0 flex-col gap-6">
          <section className="flex flex-col gap-3">
            <h2 className="text-body font-bold">{t("exports.periodLabel")}</h2>
            <SegmentedControl
              label={t("exports.quickPicksLabel")}
              value={pick}
              onValueChange={choose}
              options={[
                { value: "previous", label: t("exports.previousMonth") },
                { value: "this", label: t("exports.thisMonth") },
                { value: "custom", label: t("exports.customPeriod") },
              ]}
            />
            <div className={EXPORT_DATES}>
              {pick === "custom" ? (
                <div className="grid grid-cols-2 gap-3">
                  <label className="flex min-w-0 flex-col gap-1">
                    <span className="text-subhead text-ink-2">
                      {t("exports.fromLabel")}
                    </span>
                    <input
                      id="export-from"
                      type="date"
                      value={from}
                      required
                      onChange={(event) => setFrom(event.target.value)}
                      className={DATE_INPUT}
                    />
                  </label>
                  <label className="flex min-w-0 flex-col gap-1">
                    <span className="text-subhead text-ink-2">
                      {t("exports.toLabel")}
                    </span>
                    <input
                      id="export-to"
                      type="date"
                      value={to}
                      required
                      onChange={(event) => setTo(event.target.value)}
                      className={DATE_INPUT}
                    />
                  </label>
                </div>
              ) : (
                <p className="text-body">
                  {t("exports.periodValue", { from: day(from), to: day(to) })}
                </p>
              )}
            </div>
          </section>

          {agencies.length > 0 ? (
            <div className="flex flex-col gap-2">
              <label htmlFor="export-agency" className="text-body font-bold">
                {t("exports.agencyLabel")}
              </label>
              <Select
                id="export-agency"
                aria-describedby="export-agency-hint"
                value={agency}
                onChange={(event) => {
                  setAgency(event.target.value);
                  setDone(false);
                }}
              >
                <option value="">{t("exports.agencyAll")}</option>
                {agencies.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </Select>
              <p id="export-agency-hint" className="text-subhead text-ink-2">
                {t("exports.agencyFooter")}
              </p>
            </div>
          ) : null}
        </div>

        <fieldset className="min-w-0">
          <legend className="pb-1 text-body font-bold">
            {t("exports.sitesLabel")}
          </legend>
          <div className={EXPORT_SITES}>
            {sites.map((site) => (
              <label
                key={site.id}
                className="flex min-h-touch-target min-w-0 cursor-pointer items-center gap-3 text-body"
              >
                <input
                  type="checkbox"
                  className="size-5 shrink-0 accent-ink"
                  checked={siteIds.includes(site.id)}
                  onChange={() => toggleSite(site.id)}
                />
                <span className="min-w-0 truncate" title={site.name}>
                  {site.name}
                </span>
              </label>
            ))}
          </div>
          {sites.length > 1 ? (
            <p className="pt-1 text-subhead text-ink-2">{t("exports.sitesFooter")}</p>
          ) : null}
        </fieldset>
      </div>

      {done ? (
        <Notice tone="success" onDismiss={() => setDone(false)}>
          {t("exports.created")}
        </Notice>
      ) : null}
      {done && toReview > 0 ? (
        <Notice
          tone="info"
          autoFocus={false}
          action={
            <Link href="/manage/week" className={buttonClassName("secondary", "sm")}>
              {t("exports.toReviewLink")}
            </Link>
          }
        >
          {t("exports.toReview", { count: toReview })}
        </Notice>
      ) : null}
      {errorKey ? (
        <ErrorNotice errorKey={errorKey} onDismiss={() => setErrorKey(null)} />
      ) : null}
      <div className="md:max-w-xs">
        <Button type="submit" wide loading={submitting}>
          {t("exports.submit")}
        </Button>
      </div>
    </form>
  );
}
