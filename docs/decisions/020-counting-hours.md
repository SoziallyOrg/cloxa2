# 020: Counting hours

**Status:** accepted · 2026-12-28 · amends [004](004-exports.md) and
[011](011-export-correction-history.md)

**Context.** One forgotten stop gave four totals, and rounding differed per screen and
file. A person must be able to work a total out again from the times shown.

**Decision.** One set of rules in `packages/domain/src/counting.ts`, used everywhere:

- **Minutes.** A clock time counts as the minute shown (08:00:40 is 08:00), for starts,
  stops and breaks alike. Durations are the difference of those minutes, totals their
  sum. Stored and exported event times stay exact. On a DST night the real time counts.
- **Open shift.** Live screens count up to now, without breaks; a break stands still.
- **Forgotten stop.** Open for more than 16 hours: it counts for nothing and is marked
  "stop ontbreekt" until someone gives the real end.
- **Day.** A shift belongs to the Brussels day (and week) it started on, night shifts
  too. After midnight a running one still counts as today; once stopped it is
  yesterday's.
- **Period.** A page or export reads on to the stop of a shift that started in its
  period.

**Exports.** Formats stay `cloxa.export.v2`, v1 (self exports) and `cloxa.export.csv.v1`;
only values change. An open shift has null durations and its day a null `deviation_ms`
(empty CSV cells); every other duration is a multiple of 60 000 ms. Stored exports parse,
verify and render byte for byte as before; the CSV rounding remains only for them.
