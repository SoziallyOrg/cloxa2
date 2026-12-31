"use client";

import { useEffect, useRef, useState } from "react";

import type { KioskEventRow, KioskRosterView, KioskShiftState } from "@cloxa/db";
import { brusselsDayKey } from "@cloxa/domain";
import { brusselsLocalToInstant, t } from "@cloxa/i18n";

import { addDays } from "@/lib/corrections/days";
import { ownDay } from "@/lib/kiosk/day";
import { mondayOfWeek } from "@/lib/schedule/week-range";

import { KioskHome, type KioskEmployee } from "../kiosk/KioskHome";
import { KioskPersonScreen } from "../kiosk/KioskPersonScreen";
import type { KioskPlace } from "../kiosk/KioskTop";
import { SegmentedControl } from "../ui/SegmentedControl";

/** An iPad on its side. */
const WIDTH = 1024;
const HEIGHT = 768;
const HOUR = 3_600_000;

/** Eight made-up people: how they are now, and the hours of today. */
const TEAM: readonly (readonly [KioskShiftState, number | null])[] = [
  ["working", 6.05],
  ["working", 4.8],
  ["off", 4],
  ["on_break", 5.2],
  ["working", 6.5],
  ["off", null],
  ["working", 2.5],
  ["off", null],
];

function sampleTeam(view: KioskRosterView, now: number): KioskEmployee[] {
  const names = t("manageKiosks.previewNames").split(", ");
  return TEAM.map(([state, hours], index) => ({
    id: `voorbeeld-${index}`,
    name: names[index] ?? "",
    hasPin: true,
    state: view === "names" ? null : state,
    time:
      view === "times" && hours !== null
        ? { workedMs: hours * HOUR, stoppedAt: state === "off" ? now - 2 * HOUR : null }
        : null,
  }));
}

/** A morning since 08:02 with half an hour of pause, after two normal days. */
function sampleDay(now: number) {
  const today = brusselsDayKey(now);
  const at = (day: string, time: string) =>
    brusselsLocalToInstant(day, time).toISOString();
  const event = (type: KioskEventRow["type"], iso: string): KioskEventRow => ({
    type,
    at: iso,
    corrected: false,
  });
  const monday = mondayOfWeek(today);
  const before = [addDays(monday, 0), addDays(monday, 1)].filter((day) => day < today);
  return ownDay(
    {
      weekStart: at(monday, "00:00"),
      events: [
        ...before.flatMap((day) => [
          event("clock_in", at(day, "08:00")),
          event("clock_out", at(day, "16:00")),
        ]),
        event("clock_in", at(today, "08:02")),
        event("break_start", at(today, "12:00")),
        event("break_end", at(today, "12:30")),
      ],
    },
    "working",
    now,
  );
}

const nothing = () => undefined;

/**
 * What this tablet will show, as it looks on an iPad: the kiosk's own screens with
 * made-up people, following the choices beside it before they are saved. Only to look
 * at: nothing in it can be pressed, and a screen reader hears one sentence instead.
 */
export function KioskPreview({
  place,
  rosterView,
  showOwnHours,
}: {
  place: KioskPlace;
  rosterView: KioskRosterView;
  showOwnHours: boolean;
}) {
  const [screen, setScreen] = useState<"home" | "person">("home");
  const frame = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState<number | null>(null);
  // Halfway the afternoon of today, so the example has hours at any moment of the day.
  const [now] = useState(() =>
    brusselsLocalToInstant(brusselsDayKey(Date.now()), "14:32"),
  );

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setScale(element.clientWidth / WIDTH));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <section
      aria-label={t("manageKiosks.previewLabel")}
      className="flex min-w-0 flex-col gap-3"
    >
      <SegmentedControl
        label={t("manageKiosks.previewLabel")}
        value={screen}
        onValueChange={setScreen}
        options={[
          { value: "home", label: t("manageKiosks.previewHome") },
          { value: "person", label: t("manageKiosks.previewPerson") },
        ]}
      />
      <div className="rounded-[22px] bg-ink p-3 shadow-card">
        <div
          ref={frame}
          inert
          aria-hidden="true"
          className="relative aspect-[4/3] w-full overflow-hidden rounded-[10px] bg-paper"
        >
          {scale === null ? null : (
            <div
              // The size of the tablet, made as small as the frame.
              className="absolute top-0 left-0 origin-top-left overflow-hidden [&>*]:h-full [&>*]:min-h-0!"
              style={{ width: WIDTH, height: HEIGHT, transform: `scale(${scale})` }}
            >
              {screen === "home" ? (
                <KioskHome
                  place={place}
                  now={now}
                  employees={sampleTeam(rosterView, now.getTime())}
                  selected={null}
                  onSelect={nothing}
                  onSubmitPin={nothing}
                />
              ) : (
                <KioskPersonScreen
                  name={t("manageKiosks.previewNames").split(", ")[0]!}
                  state="working"
                  day={showOwnHours ? sampleDay(now.getTime()) : null}
                  now={now}
                  onClock={() => Promise.resolve(false)}
                  onBack={nothing}
                />
              )}
            </div>
          )}
        </div>
      </div>
      <p className="text-subhead text-ink-2">{t("manageKiosks.previewNote")}</p>
    </section>
  );
}
