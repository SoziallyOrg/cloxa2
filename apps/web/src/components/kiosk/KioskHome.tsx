"use client";

import { useEffect, useMemo, useState } from "react";
import { Delete, Search } from "lucide-react";

import type { KioskShiftState } from "@cloxa/db";
import { formatBrusselsTime, t } from "@cloxa/i18n";

import type { KioskTileTime } from "@/lib/kiosk/day";
import { firstName, INACTIVITY_RETURN_MS } from "@/lib/kiosk/machine";
import { applyPadKey, PIN_MAX_LENGTH, PIN_MIN_LENGTH } from "@/lib/kiosk/pin-pad";

import { Logo } from "../brand/Logo";
import { formatBarTime } from "../clock/clock-bar";
import { statusWord } from "../clock/format";
import { Notice } from "../ui/Notice";
import { Button } from "../ui/Button";
import { cx } from "../ui/cx";
import { KioskShell } from "./KioskShell";
import { KioskTop, type KioskPlace } from "./KioskTop";

export interface KioskEmployee {
  readonly id: string;
  readonly name: string;
  /** `false` shows "no PIN yet" instead of the pad. */
  readonly hasPin?: boolean;
  /** Null when this tablet shows names only. */
  readonly state?: KioskShiftState | null;
  /** Null unless this tablet shows times, and for someone who did not work today. */
  readonly time?: KioskTileTime | null;
}

export interface KioskHomeProps {
  place: KioskPlace;
  /** The time on the top bar. */
  now: Date;
  employees: readonly KioskEmployee[];
  /** The tapped tile, or null for the name grid. Owned by the caller. */
  selected: KioskEmployee | null;
  onSelect: (employee: KioskEmployee | null) => void;
  /** Called with 4 to 6 digits when OK is pressed. The pad clears itself. */
  onSubmitPin: (employeeId: string, pin: string) => void | Promise<void>;
  /** While the PIN is being checked. */
  busy?: boolean;
  /** Shown above the pad, e.g. a wrong PIN. */
  error?: string | null;
  /** Shown above the name tiles, e.g. that the tablet has no internet. */
  notice?: string | null;
}

const SEARCH_THRESHOLD = 12;
/** Up to here the tiles are large (four by two on a tablet on its side). */
const ROOMY_UP_TO = 8;
/** Too few to fill the screen: tiles of a normal height, from the top. */
const FEW = 4;
const ZERO_DIGIT = "0";
const DIGIT_ROWS = [
  ["1", "2", "3"],
  ["4", "5", "6"],
  ["7", "8", "9"],
] as const;

/** The tile takes the colour of the status, like everywhere in Cloxa; the words say it too. */
const TILE_TONE: Record<KioskShiftState, { tile: string; words: string }> = {
  working: { tile: "on-forest bg-forest text-white", words: "text-on-forest-2" },
  on_break: { tile: "bg-break text-break-ink", words: "" },
  off: { tile: "bg-card", words: "text-ink-2" },
};

function NameTile({
  employee,
  roomy,
  onSelect,
}: {
  employee: KioskEmployee;
  roomy: boolean;
  onSelect: () => void;
}) {
  const state = employee.state ?? "off";
  const tone = TILE_TONE[state];
  const words =
    state !== "off"
      ? statusWord(state)
      : employee.time?.stoppedAt
        ? t("kiosk.tileStopped", {
            time: formatBrusselsTime(new Date(employee.time.stoppedAt)),
          })
        : null;
  return (
    <button
      type="button"
      onClick={onSelect}
      // The name alone is what someone looks for; the rest is read after it.
      aria-labelledby={`name-${employee.id}`}
      aria-describedby={words === null ? undefined : `status-${employee.id}`}
      className={cx(
        "focus-ring flex h-full min-h-kiosk-tile w-full min-w-0 pressable-large flex-col justify-between gap-3 rounded-clock p-5 text-left shadow-card",
        tone.tile,
      )}
    >
      <span
        id={`name-${employee.id}`}
        className={cx(
          "line-clamp-2 w-full break-words",
          roomy ? "text-title-2" : "text-title-3",
        )}
      >
        {employee.name}
      </span>
      {words !== null || employee.time ? (
        <span className="flex flex-wrap items-baseline gap-x-3">
          {employee.time ? (
            <span className="text-title-2 font-extrabold tabular-nums">
              {formatBarTime(employee.time.workedMs)}
            </span>
          ) : null}
          {words !== null ? (
            <span
              id={`status-${employee.id}`}
              className={cx("text-body font-semibold", tone.words)}
            >
              {words}
            </span>
          ) : null}
        </span>
      ) : null}
    </button>
  );
}

/** "4 aan het werk", "1 met pauze"; nothing on a tablet that shows names only. */
function Counts({ employees }: { employees: readonly KioskEmployee[] }) {
  const count = (state: KioskShiftState) =>
    employees.filter((employee) => employee.state === state).length;
  const parts = [
    {
      key: "working",
      dot: "bg-forest",
      count: count("working"),
      text: "kiosk.countWorking",
    },
    {
      key: "on_break",
      dot: "bg-break",
      count: count("on_break"),
      text: "kiosk.countBreak",
    },
  ] as const;
  return (
    <p className="flex flex-wrap gap-x-6 gap-y-1 text-body font-semibold text-ink-2">
      {parts.map((part) =>
        part.count > 0 ? (
          <span key={part.key} className="inline-flex items-center gap-2">
            <span
              aria-hidden="true"
              className={cx("size-3.5 rounded-full", part.dot)}
            />
            {t(part.text, { count: part.count })}
          </span>
        ) : null,
      )}
    </p>
  );
}

/** A wall-mounted tablet flow: pick your name, then enter your pincode. */
export function KioskHome({
  place,
  now,
  employees,
  selected,
  onSelect,
  onSubmitPin,
  busy = false,
  error = null,
  notice = null,
}: KioskHomeProps) {
  const [query, setQuery] = useState("");
  const [pin, setPin] = useState("");

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (needle === "") return employees;
    return employees.filter((employee) => employee.name.toLowerCase().includes(needle));
  }, [employees, query]);

  // A half-typed search is not for the next person: it clears itself when
  // nobody touches the tablet (the same wait as the PIN screen).
  useEffect(() => {
    if (query === "") return;
    const id = window.setTimeout(() => setQuery(""), INACTIVITY_RETURN_MS);
    return () => window.clearTimeout(id);
  }, [query]);

  function pressKey(key: string) {
    if (busy) return;
    setPin(applyPadKey(pin, key));
  }

  function submit() {
    if (busy || selected === null || pin.length < PIN_MIN_LENGTH) return;
    void onSubmitPin(selected.id, pin);
    setPin("");
  }

  function back() {
    setPin("");
    setQuery("");
    onSelect(null);
  }

  // A physical keyboard or numpad types on the pad too.
  const padOpen = selected !== null && selected.hasPin !== false;
  useEffect(() => {
    if (!padOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "Enter") {
        // A focused button keeps its own Enter (Terug, a digit key).
        if (event.target instanceof HTMLButtonElement) return;
        event.preventDefault();
        submit();
      } else if (event.key === "Backspace" || /^[0-9]$/.test(event.key)) {
        event.preventDefault();
        pressKey(event.key);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  if (selected === null) {
    return (
      <KioskShell top={<KioskTop {...place} now={now} />}>
        <div className="flex w-full flex-1 flex-col gap-5 px-6 pt-6 pb-4 md:px-10">
          <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-2">
            <h1 className="text-title-1 font-extrabold">{t("kiosk.chooseEmployee")}</h1>
            <Counts employees={employees} />
          </div>

          {/* No focus grab: it must not take the keyboard away from the search. */}
          {notice ? (
            <Notice tone="error" autoFocus={false}>
              {notice}
            </Notice>
          ) : null}

          {employees.length > SEARCH_THRESHOLD ? (
            <label className="flex min-h-16 items-center gap-3 rounded-clock border-[1.5px] border-field bg-card px-5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-forest">
              <Search aria-hidden="true" className="size-6 text-ink-2" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t("kiosk.searchPlaceholder")}
                aria-label={t("common.search")}
                className="w-full bg-transparent text-body outline-none placeholder:text-ink-2"
              />
            </label>
          ) : null}

          {employees.length === 0 ? (
            <div className="rounded-card bg-card p-8 text-center shadow-card">
              <p className="text-body">{t("kiosk.noEmployees")}</p>
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center gap-5 rounded-card bg-card p-8 text-center shadow-card">
              <p role="status" className="text-body">
                {t("kiosk.noMatches")}
              </p>
              <Button variant="secondary" size="lg" onClick={() => setQuery("")}>
                {t("kiosk.clearSearch")}
              </Button>
            </div>
          ) : null}

          {/* A small team fills the screen; a large one gets smaller tiles and scrolls. */}
          <ul
            className={cx(
              "grid gap-4",
              filtered.length <= FEW
                ? "auto-rows-[220px]"
                : "flex-1 auto-rows-[minmax(120px,1fr)]",
              filtered.length <= ROOMY_UP_TO
                ? "grid-cols-[repeat(auto-fit,minmax(240px,1fr))]"
                : "grid-cols-[repeat(auto-fill,minmax(200px,1fr))]",
            )}
          >
            {filtered.map((employee) => (
              <li key={employee.id} className="min-w-0">
                <NameTile
                  employee={employee}
                  roomy={filtered.length <= ROOMY_UP_TO}
                  onSelect={() => {
                    setPin("");
                    setQuery("");
                    onSelect(employee);
                  }}
                />
              </li>
            ))}
          </ul>
          <p className="mt-auto flex justify-end">
            <Logo size="sm" />
          </p>
        </div>
      </KioskShell>
    );
  }

  if (selected.hasPin === false) {
    return (
      <KioskShell
        top={<KioskTop {...place} now={now} />}
        className="items-center justify-center p-6"
      >
        <div className="flex w-full max-w-md flex-col items-center gap-6 rounded-hero bg-card p-8 text-center shadow-card">
          <h1 className="text-title-1">{selected.name}</h1>
          <p className="text-body">{t("kiosk.noPin")}</p>
          <Button variant="secondary" size="lg" onClick={back}>
            {t("kiosk.backToNames")}
          </Button>
        </div>
      </KioskShell>
    );
  }

  return (
    <KioskShell top={<KioskTop {...place} now={now} />}>
      {/* On its side: who and how far on the left, the keys on the right. */}
      <div className="mx-auto grid w-full max-w-md flex-1 content-center gap-6 p-6 lg:max-w-none lg:grid-cols-[1fr_1.25fr] lg:content-stretch lg:gap-10 lg:px-10">
        <div className="flex flex-col items-center gap-4 text-center lg:items-start lg:justify-center lg:gap-6 lg:text-left">
          <div className="flex flex-col gap-1 lg:gap-3">
            <h1 className="text-title-1 font-extrabold break-words lg:text-[52px] lg:leading-[56px]">
              {t("kiosk.pinTitle", { name: firstName(selected.name) })}
            </h1>
            <p className="text-body text-ink-2 lg:text-title-3 lg:font-normal">
              {t("kiosk.pinHint")}
            </p>
            <p className="text-body text-ink-2">{t("kiosk.pinForgotten")}</p>
          </div>

          {error ? <Notice tone="error">{error}</Notice> : null}

          {/* Six places, so a longer code is no surprise; the last two are not needed. */}
          <div className="flex gap-3 lg:gap-4" aria-hidden="true">
            {Array.from({ length: PIN_MAX_LENGTH }, (_, index) => (
              <span
                key={index}
                className={cx(
                  "size-5 rounded-full border-2 lg:size-8 lg:border-[3px]",
                  index < pin.length
                    ? "border-forest bg-forest"
                    : index < PIN_MIN_LENGTH
                      ? "border-forest"
                      : "border-idle-bar",
                )}
              />
            ))}
          </div>
          <p className="sr-only" role="status">
            {t("kiosk.pinEntered", { count: pin.length })}
          </p>

          <div className="hidden lg:block">
            <Button variant="secondary" size="lg" onClick={back}>
              {t("kiosk.backToNames")}
            </Button>
          </div>
        </div>

        <div className="grid w-full auto-rows-fr grid-cols-3 gap-3 rounded-hero bg-card p-5 shadow-card md:p-6">
          {DIGIT_ROWS.flat().map((digit) => (
            <button
              key={digit}
              type="button"
              disabled={busy}
              onClick={() => pressKey(digit)}
              className={PIN_KEY}
            >
              {digit}
            </button>
          ))}
          <button
            type="button"
            disabled={busy}
            onClick={() => setPin("")}
            className={cx(PIN_KEY, "text-title-3")}
          >
            {t("kiosk.pinClear")}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => pressKey(ZERO_DIGIT)}
            className={PIN_KEY}
          >
            {ZERO_DIGIT}
          </button>
          <button
            type="button"
            aria-label={t("kiosk.pinBackspace")}
            disabled={busy || pin.length === 0}
            onClick={() => pressKey("Backspace")}
            className={cx(PIN_KEY, "flex items-center justify-center")}
          >
            <Delete aria-hidden="true" className="size-8" />
          </button>
          <button
            type="button"
            aria-busy={busy || undefined}
            disabled={busy || pin.length < PIN_MIN_LENGTH}
            onClick={submit}
            className="focus-ring on-forest col-span-3 min-h-pin-key w-full pressable-large rounded-clock bg-forest text-title-1 text-white disabled:cursor-not-allowed disabled:bg-idle disabled:text-ink [@media(max-height:840px)]:min-h-primary-action"
          >
            {t("kiosk.pinConfirm")}
          </button>
        </div>

        <div className="lg:hidden">
          <Button variant="secondary" size="md" wide onClick={back}>
            {t("kiosk.backToNames")}
          </Button>
        </div>
      </div>
    </KioskShell>
  );
}

/** Large round-rect keys (88px) on the white pad card: easy with gloves and cold hands. */
const PIN_KEY =
  "focus-ring pressable-large min-h-pin-key w-full rounded-clock border-[1.5px] border-line bg-paper text-title-1 disabled:cursor-not-allowed disabled:opacity-60 [@media(max-height:840px)]:min-h-primary-action";
