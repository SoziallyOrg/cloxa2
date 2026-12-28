import type { Route } from "next";
import Link from "next/link";

import { t } from "@cloxa/i18n";

import type { RequestModel } from "@/lib/manage/requests";

import { cx } from "../ui/cx";
import { StatusLine } from "../ui/StatusLine";
import {
  DecisionButtons,
  type ApproveAction,
  type RejectAction,
} from "./DecisionButtons";

export interface RequestCardProps {
  readonly request: RequestModel;
  /** The employee's page on that day, built by the server with the way back. */
  readonly dayHref: string;
  /** `soft`: grey card for the white side panel. `plain`: white card on the paper page. */
  readonly surface?: "soft" | "plain";
  /** The viewer's own question, which only an owner may decide: says so instead of the buttons. */
  readonly own: boolean;
  readonly approveAction?: ApproveAction;
  readonly rejectAction?: RejectAction;
}

/**
 * One correction request in identity D: who and which day, the employee's
 * own words, then two tiles, "Was" on white and "Wordt" on forest, and the
 * decisions. The caller wraps it (`li` on a page, a plain div in the panel).
 */
export function RequestCard({
  request,
  dayHref,
  surface = "plain",
  own,
  approveAction,
  rejectAction,
}: RequestCardProps) {
  const { id, employeeName, decision } = request;
  return (
    <div
      className={cx(
        "flex flex-col gap-3 rounded-card p-4",
        surface === "soft" ? "bg-paper" : "bg-card shadow-card",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col">
          {/* Focus lands here when the request above it has been decided. */}
          <h3
            tabIndex={-1}
            className="focus-ring rounded-control text-headline break-words"
          >
            {employeeName}
          </h3>
          <p className="text-subhead text-ink-2">
            {request.dayLabel} · {request.kindLabel}
          </p>
          {request.siteName ? (
            <p className="text-subhead text-ink-2">
              {t("manageVragen.siteLine", { site: request.siteName })}
            </p>
          ) : null}
          {request.actorLine ? (
            <p className="text-caption text-ink-2">{request.actorLine}</p>
          ) : null}
        </div>
        {decision ? (
          <StatusLine size="sm" tone={decision.tone} label={decision.statusLabel} />
        ) : request.offline ? (
          <span className="shrink-0 rounded-control border border-line px-2 text-caption leading-6 text-ink-2">
            {t("offline.shiftBadge")}
          </span>
        ) : null}
      </div>

      {request.reason ? (
        <p className="text-subhead break-words text-ink-2">
          <span className="sr-only">
            {request.origin === "manager"
              ? t("manageVragen.reasonLabelManager")
              : t("manageVragen.reasonLabel")}
            :{" "}
          </span>
          {t("manageVragen.reasonQuote", { reason: request.reason })}
        </p>
      ) : null}

      <div className="grid grid-cols-2 gap-2">
        <div className="flex min-w-0 flex-col rounded-control border border-line bg-card px-3 py-2">
          <span className="text-caption-2 text-ink-2">
            {t("manageVragen.wasLabel")}
          </span>
          <span className="text-title-3 break-words tabular-nums">
            {request.was ?? t("manageVragen.noneValue")}
          </span>
        </div>
        <div className="flex min-w-0 flex-col rounded-control bg-forest px-3 py-2 text-white">
          <span className="text-caption-2 text-on-forest-2">
            {t("manageVragen.wordtLabel")}
          </span>
          <span className="text-title-3 break-words tabular-nums">
            {request.wordt ?? t("manageVragen.removedValue")}
          </span>
        </div>
      </div>

      {request.removes ? <p className="text-subhead">{request.removes}</p> : null}

      {request.resultingShiftLabel ? (
        <p className="text-subhead text-ink-2">
          {t("manageVragen.resultingShiftLabel", {
            value: request.resultingShiftLabel,
          })}
        </p>
      ) : null}

      {decision?.note ? (
        <p className="text-subhead break-words text-ink-2">
          {t("manageVragen.decidedNote", { note: decision.note })}
        </p>
      ) : null}

      <Link
        href={dayHref as Route}
        aria-label={t("manageVragen.viewDayLabel", {
          name: employeeName,
          day: request.dayLabel,
        })}
        className="focus-ring inline-flex min-h-touch-target items-center self-start rounded-control text-subhead font-semibold text-forest underline"
      >
        {t("manageVragen.viewDay")}
      </Link>

      {approveAction && rejectAction && own ? (
        <p className="text-subhead text-ink-2">{t("manageVragen.ownRequest")}</p>
      ) : approveAction && rejectAction ? (
        <DecisionButtons
          id={id}
          employeeName={employeeName}
          dayLabel={request.dayLabel}
          size={surface === "soft" ? "sm" : "md"}
          approveAction={approveAction}
          rejectAction={rejectAction}
        />
      ) : null}
    </div>
  );
}
