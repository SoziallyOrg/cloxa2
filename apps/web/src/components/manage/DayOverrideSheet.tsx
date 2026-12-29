"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { formatBrusselsDate, t, type CatalogKey } from "@cloxa/i18n";

import { setDayOverrideAction } from "@/app/manage/(beveiligd)/medewerker/[id]/rooster/actions";
import { callAction } from "@/lib/actions/call";
import {
  validateDayBlocks,
  type ScheduleBlockErrorCode,
} from "@/lib/schedule/validate";
import { MAX_BLOCKS_PER_DAY, type ScheduleFormBlock } from "@/lib/schedule/types";

import { ErrorNotice } from "../ui/ActionError";
import { Button } from "../ui/Button";
import { cx } from "../ui/cx";
import { Row } from "../ui/List";
import { EditPanel } from "../ui/EditPanel";
import { inputClassName } from "../ui/TextInput";

const BLOCK_ERROR_KEY: Record<ScheduleBlockErrorCode, CatalogKey> = {
  tooManyBlocks: "schedule.errorTooManyBlocks",
  invalidTime: "schedule.errorInvalidTime",
  zeroLength: "schedule.errorZeroLength",
  overlap: "schedule.errorOverlap",
  afterOvernight: "schedule.errorAfterOvernight",
  overlapNextDay: "schedule.errorOverlapNextDay",
};

const TIME_INPUT = cx(
  inputClassName,
  "min-h-control min-w-0 px-3! text-title-3 tabular-nums",
);

/** Saves one day through the server action; shared by the sheet and the quick button. */
async function saveDay(
  employeeId: string,
  date: string,
  blocks: readonly ScheduleFormBlock[],
): Promise<CatalogKey | null> {
  const call = await callAction(
    () => setDayOverrideAction(employeeId, { date, blocks }),
    "dayOverride.errorGeneric",
  );
  if (!call.ok) return call.errorKey;
  if (!call.value.ok) {
    return (call.value.errorKey ?? "dayOverride.errorGeneric") as CatalogKey;
  }
  return null;
}

export interface DayOverrideSheetProps {
  employeeId: string;
  employeeName: string;
  /** Brussels day, `YYYY-MM-DD`. */
  date: string;
  /** The row's left text ("ma 14 dec") and right text ("08:00-16:00" or "Vrij"). */
  label: string;
  value: string;
  /** The day's current blocks, to start from. */
  blocks: readonly ScheduleFormBlock[];
  /** Fewer than 7 working days from today. */
  shortNotice: boolean;
}

/**
 * "Deze dag aanpassen": a row on the person page that opens a sheet. The day
 * can be made free or get other hours; the weekly pattern stays. There is no
 * reason field on purpose: a day off is only "geen werk gepland".
 */
export function DayOverrideSheet({
  employeeId,
  employeeName,
  date,
  label,
  value,
  blocks: initialBlocks,
  shortNotice,
}: DayOverrideSheetProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [blocks, setBlocks] = useState<readonly ScheduleFormBlock[]>(initialBlocks);
  const [submitting, setSubmitting] = useState<"off" | "hours" | null>(null);
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);

  const blockError = validateDayBlocks(blocks);

  function openSheet() {
    setBlocks(initialBlocks);
    setErrorKey(null);
    setOpen(true);
  }

  async function submit(kind: "off" | "hours") {
    if (kind === "hours" && (blockError || blocks.length === 0)) return;
    setSubmitting(kind);
    setErrorKey(null);
    const failed = await saveDay(employeeId, date, kind === "off" ? [] : blocks);
    setSubmitting(null);
    if (failed) {
      setErrorKey(failed);
      return;
    }
    setOpen(false);
    router.refresh();
  }

  function updateBlock(index: number, field: "start" | "end", next: string) {
    setBlocks((current) =>
      current.map((block, i) => (i === index ? { ...block, [field]: next } : block)),
    );
  }

  return (
    <>
      <Row
        title={label}
        value={value}
        action={t("ui.change")}
        aria-haspopup="dialog"
        aria-label={`${t("dayOverride.sheetTitle")}: ${label}, ${value}`}
        onClick={openSheet}
      />
      <EditPanel
        open={open}
        onClose={() => setOpen(false)}
        title={t("dayOverride.sheetTitle")}
        description={t("dayOverride.sheetDescription", {
          name: employeeName,
          date: formatBrusselsDate(new Date(`${date}T12:00:00Z`)),
        })}
        closeLabel={t("ui.cancel")}
      >
        {open ? (
          <div className="flex flex-col gap-6">
            {errorKey ? (
              <ErrorNotice errorKey={errorKey} onDismiss={() => setErrorKey(null)} />
            ) : null}
            {shortNotice ? (
              <p className="px-1 text-subhead font-medium text-attention">
                {t("dayOverride.shortNotice")}
              </p>
            ) : null}
            <div className="flex flex-col gap-2">
              <Button
                type="button"
                wide
                loading={submitting === "off"}
                disabled={submitting !== null}
                onClick={() => void submit("off")}
              >
                {t("dayOverride.markOff")}
              </Button>
              <p className="px-1 text-subhead text-ink-2">
                {t("dayOverride.dayOffNote")}
              </p>
            </div>

            <form
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void submit("hours");
              }}
              className="flex flex-col gap-4"
            >
              <h3 className="text-subhead text-ink-2">
                {t("dayOverride.hoursHeading")}
              </h3>
              {blocks.map((block, index) => {
                const number = index + 1;
                return (
                  <div key={index} className="grid grid-cols-2 items-end gap-3">
                    <label className="flex flex-col gap-1">
                      <span className="text-subhead text-ink-2">
                        {t("dayOverride.from")}
                      </span>
                      <input
                        type="time"
                        aria-label={t("dayOverride.timeFromLabel", { number })}
                        value={block.start}
                        onChange={(event) =>
                          updateBlock(index, "start", event.target.value)
                        }
                        className={TIME_INPUT}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-subhead text-ink-2">
                        {t("dayOverride.to")}
                      </span>
                      <input
                        type="time"
                        aria-label={t("dayOverride.timeToLabel", { number })}
                        value={block.end}
                        onChange={(event) =>
                          updateBlock(index, "end", event.target.value)
                        }
                        className={TIME_INPUT}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setBlocks((current) => current.filter((_, i) => i !== index))
                      }
                      className="focus-ring col-span-2 min-h-touch-target justify-self-start rounded-control px-1 text-body text-danger pressable"
                    >
                      {t("dayOverride.removeBlock")}
                    </button>
                  </div>
                );
              })}
              {blockError ? (
                <p role="alert" className="font-semibold text-danger">
                  {t(BLOCK_ERROR_KEY[blockError])}
                </p>
              ) : null}
              {blocks.length < MAX_BLOCKS_PER_DAY ? (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() =>
                    setBlocks((current) => [
                      ...current,
                      { start: "09:00", end: "17:00" },
                    ])
                  }
                >
                  {t("dayOverride.addBlock")}
                </Button>
              ) : null}
              <Button
                type="submit"
                wide
                loading={submitting === "hours"}
                disabled={
                  submitting !== null || blocks.length === 0 || blockError !== null
                }
              >
                {t("dayOverride.save")}
              </Button>
            </form>
          </div>
        ) : null}
      </EditPanel>
    </>
  );
}

export interface DayOffButtonProps {
  employeeId: string;
  employeeName: string;
  /** Brussels day, `YYYY-MM-DD` (today). */
  date: string;
}

/** "Vrij vandaag": one tap on the "nog niet gestart" item; undo via the person page. */
export function DayOffButton({ employeeId, employeeName, date }: DayOffButtonProps) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<CatalogKey | null>(null);

  async function handleClick() {
    setSubmitting(true);
    setErrorKey(null);
    const failed = await saveDay(employeeId, date, []);
    setSubmitting(false);
    if (failed) {
      setErrorKey(failed);
      return;
    }
    router.refresh();
  }

  return (
    <>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        wide
        loading={submitting}
        aria-label={t("dayOverride.offTodayFor", { name: employeeName })}
        onClick={() => void handleClick()}
      >
        {t("dayOverride.offToday")}
      </Button>
      {errorKey ? (
        <ErrorNotice errorKey={errorKey} onDismiss={() => setErrorKey(null)} />
      ) : null}
    </>
  );
}
