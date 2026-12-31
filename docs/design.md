# Cloxa design: identity D ("Signaal + ring")

Approved by the owner on 2026-10-02. The reference is `docs/design/identity-d.png`
(source: `docs/design/identity-d.html`). When this text and the picture disagree, the
picture wins. Earlier directions (paper/cobalt, direction C, the iOS-fidelity pass) are
retired: nothing may look like a stock iOS screen (no grouped inset Settings lists, no
translucent blurred bars, no SF-style large titles, no iOS switches or action sheets).

## Principles

1. **One obvious action per screen.** The main action is the lime button. There is one
   lime button per view at most.
2. **Status is a colour block, always with words.** Forest green = working, amber =
   pause, grey = not working, soft red = needs attention. Never colour alone.
3. **The logo is the timer.** The work timer is the logo's open "c" ring with the "now"
   dot in the gap. The same ring returns small in the clock bar and in detail panels.
4. **Calm, big, plain.** Seniors and non-technical staff: 18px base, targets ≥48px,
   primary clock action ≥72px, B1 Dutch.
5. **Desktop is its own layout**, not a wide phone (see Desktop).

## Tokens (`packages/ui-tokens`)

Light only for now (no dark mode: the forest surfaces are the "dark" of the brand).

| Token         | Value     | Use                                                      |
| ------------- | --------- | -------------------------------------------------------- |
| `forest`      | `#0E4A33` | brand, working status, primary buttons, active nav, bars |
| `forest-deep` | `#0A3626` | text on lime                                             |
| `lime`        | `#B5F04E` | THE main action and the "now" dot, only on forest        |
| `leaf`        | `#1FA855` | the "now" dot/accent on light surfaces (logo on light)   |
| `ink`         | `#10231B` | text                                                     |
| `ink-2`       | `#5F6B64` | secondary text (≥4.5:1 on paper and card)                |
| `paper`       | `#F5F6F1` | page background                                          |
| `card`        | `#FFFFFF` | cards, sidebar, panels                                   |
| `line`        | `#E2E5DC` | hairlines, outline buttons                               |
| `track`       | `#EDEFE7` | timeline track, toggle background `#E6E9DF`              |
| `on-forest-2` | `#B7D2C4` | secondary text on forest                                 |
| `break`       | `#F6C453` | pause block; text on it `#6B4A00`                        |
| `idle`        | `#DDE1D6` | "niet bezig" block; done bars `#AEB6AD`                  |
| `danger`      | `#D8432E` | destructive/attention button; attention bar              |
| `danger-tint` | `#FCE4DE` | attention block; text on it `#6F1E12`                    |

- **Type:** Bricolage Grotesque Variable, self-hosted (`@fontsource-variable`), weights
  400–800. Numbers and titles are bold (700–800) with tight tracking; body 500/400.
  Sizes: timer 50–92px, page title 34–40px, section 18px/700, body 17–18px, secondary
  14.5–16px, group label 13.5–14px/700 (uppercase only for tiny labels).
- **Radius:** buttons and nav items 12px; cards and rows 14–20px; the clock block and
  primary button 20px; hero bottom 32px. Never full pills, never square.
- **Elevation:** cards get `0 1px 2px rgb(16 35 27 / .06)`; floating bars none (they are
  solid forest). No blur, no translucency.

## Signature components

- **CRing** (logo timer): 270° open ring, gap on the right, round caps; track
  `white/16%` on forest (`track` on light); progress white on forest (`forest` on
  light); the dot sits in the gap (lime on forest, leaf on light) and pulses gently
  while the clock runs (respect `prefers-reduced-motion`). Progress = worked time vs
  planned shift length; with no plan, vs 8 hours; it never exceeds full.
- **Status hero** (employee Klok): a block with rounded bottom that takes the status
  colour: forest (working), amber (pause), card/idle (not started, finished). Holds
  logo, role switch, CRing with "Je werkt · 4u 12 · sinds 08:02", the primary button and
  the secondary button. Nothing stands above it: what the manager changed or answered
  comes under the clock, so the button never moves away from under a finger.
- **Role switch**: a two-segment toggle "Mijn klok | Beheer". Shown only when the user
  has both an employee record and a manager/admin/owner role. Phone: top right of every
  top-level screen. Desktop: top of the sidebar. Plain links (`/app`, `/manage`).
- **Clock bar**: whenever the user is clocked in (working or on pause) and is NOT on the
  Klok screen: a forest block with small CRing, "Jij werkt" + running time, and buttons
  Pauze / Stop werk (on pause only "Verder werken", stopping is refused then; the block
  turns amber). Phone: docked above the tab bar. Desktop: at the bottom of the sidebar,
  or along the bottom of the page when the window is too low for the menu and the block
  together (`tall-desktop`: 1024 × 752px). The page keeps room for it (`above-tab-bar`),
  so it never covers a button. Stop werk asks for one confirmation.
- **Status group header**: a small coloured bar ("Aan het werk 4") above its rows.
- **Day timeline**: one row per person: name, a rounded track 06:00–18:00 (window widens
  for early/late/overnight work) with a forest bar, amber pause segments, grey for
  finished, dashed outline for planned, red for attention; hours worked and a short
  status on the right; a vertical "now" line with a forest pill "● 12:14".
- **Was / Wordt**: correction requests show two tiles, "Was" on white and "Wordt" on
  forest, then Goedkeuren (forest) and Weigeren (outline).
- **Buttons**: primary action lime on forest surfaces, forest on light surfaces;
  secondary = outline (`line`) on light, `white/14%` on forest; destructive = `danger`.
- **Tab bar** (phone): white, 4 items (5 for managers), the active one is a forest
  rounded tile with white text. Icon + word.
- **Toggle / tabs**: `#E6E9DF` container, 14px radius, the active segment forest with
  white text. In the role switch it is a white tile, or a lime tile on forest.

## Layout

### Phone (<768px)

Top row = logo left, role switch right. Content on `paper` with white cards. Clock bar
(if any) above the tab bar. Manager lists are grouped under status group headers; each
person row shows a mini timeline bar.

### Desktop (≥1024px sidebar; side panel docked only ≥1280px)

768–1023px: the sidebar collapses to icons. Below 1280px there is no docked side panel:
the main column keeps the full width and the panel content opens in an EditPanel (a
400px drawer from 768px, a full screen below) when a row is chosen (Vandaag also has a
"Vragen n" button in the title row that opens it on that tab). The same rule holds for
Team, Vragen and Uren.

Three columns:

1. **Sidebar** (244px, white): logo, role switch, navigation (active = forest tile),
   clock bar docked at the bottom.
2. **Main** (fluid, `paper`): title row with page actions on the right, then content
   built for width: stat blocks in a row, timeline, real tables with columns (Team,
   Uren, Exports, Activiteitenlog, Kiosks). Everything starts at the left edge and every
   page uses the whole width, see below.
3. **Side panel** (330px, white, ≥1280px only): context for the selection, with a
   heading and "Sluiten". It exists only while it has something to show; otherwise the
   main column has the full width. On Vandaag it has two tabs above the heading,
   "Medewerker" (selected person: clock block with CRing, today's events, indicative
   week totals, actions) and "Vragen n" (Was/Wordt cards), and shows the open questions
   while nobody is chosen. On table pages it shows the selected row's detail instead of
   navigating away.

The employee area on desktop uses the same shell: sidebar (Klok, Uren, Vragen, Ik), main
with the status hero as a card next to today's/this week's facts, no stretched phone
column.

How a page fills the width (`components/ui/page-columns.ts`):

- **Many of one kind** (people, exports, log lines): a table.
- **A few of one kind** (settings, modules, locations): white cards, two across from
  1024px and three from 1536px, or as many as fit. A card that leads somewhere is the
  link itself; one that acts names the action ("Wijzigen").
- **A directory** (Meer, Ik): sections with a heading and their cards. Meer: up to four
  across, in the same columns in every section, and nothing that is in the sidebar
  already (Exports, Kiosks and signing out show there on phones only). Ik: two sections
  beside each other from 1280px.
- **A task** (weekrooster, correction steps, kiosk-pincode, the staff text): the task on
  the left and from 1280px what helps to do it on the right: the explanation, the
  answers so far, earlier versions. With nothing to show there, the task takes it all.
- Only running text keeps a line length of at most 720px. Fields and buttons keep a
  normal size (a time or a button at most 320px); the card around them fills the width.

## "Fully built" checklist (every screen)

Loading skeleton, empty state with a next step, error state with retry, success
feedback, disabled and pending button states, focus-visible ring (2px forest, on forest
surfaces 2px lime), keyboard reachable, works at 320px width and at 200% zoom.

## Copy

nl-BE via `packages/i18n` only. Short and concrete ("Stop werk", "Pauze nemen", "Verder
werken"). Counters are labelled "indicatief". No compliance claims (see CLAUDE.md).

Glossary (one word per concept; `packages/i18n/src/terminology.test.ts` guards it):

- Roles: Medewerker / Leidinggevende / Beheerder / Eigenaar; "leidinggevende" in text.
- An employee's request to fix hours: "vraag" on both sides. "Aanvraag" = pilot only.
- A manager's own change: "correctie". Outcomes: Goedgekeurd / Geweigerd / Ingetrokken.
- A worked period: "dienst", never "shift". Worked time: "Gewerkt", never "Netto".
- Cancel: "Annuleer". Clocked in: "je werkt" ("aangemeld" means logged in).
- Integrity check: "geen breuk in de keten", never "onveranderd" or "alles klopt".
- Frozen v2 export headers keep their words ("Netto (min)", "Afgewezen").

## Motion and navigation

- Pages never slide; the shell stays still and content swaps in place. Four durations
  (`--duration-feedback` 100ms, `-popover` 120ms, `-panel` 180ms, `-confirmation` 200ms)
  and two curves (`--ease-enter`, `--ease-exit`). Nothing else moves. What fades or
  slides in also goes out, faster than it came; only a real running clock pulses, never
  a decoration.
- Only the large clock buttons scale on press (`pressable-large`). Rows and cards get
  the `fill` background under the mouse and `pressed` while held. Other buttons and
  links get a shade under the mouse, never see-through, and dim to 85% while held
  (`pressable`). Selection (segments, tabs, switch, menu) changes at once, before the
  server answers; the old content dims until the new content is there.
- No pull-to-refresh: a "Vernieuwen" button with "Bijgewerkt om {time}" in the header,
  always first under the title, before a date or week number. It asks the server first
  (`lib/net/refresh.ts`), so without internet the page stays.
- Back: phone is a text link "Terug naar {plek}", desktop (xl) is a breadcrumb. It
  returns to the list as it was: filters, week and scroll position (`ui/BackNavLink`).
  The link itself carries an allowlisted word (`?van=vandaag|week|team|vragen`) plus
  that list's own checked values (`lib/manage/overviews.ts`), never a URL, name or free
  text. A page that is also in the sidebar has a way back on phones only
  (`back.phoneOnly`).
- The browser's back button does what "Terug" does, also inside the correction wizard:
  one step back, everything filled in kept. What is finished replaces its own entry (a
  saved form, a used login code, a chosen location or organization, a paired tablet), so
  back never opens it again.
- Navigation lists are task cards (icon, title, one line), not inset groups; a chevron
  only on a row that goes to another screen, an action label ("Wijzigen") otherwise.
- A row that opens its detail says so: "Bekijken" as the last cell of a table
  (`ui/RowOpen`, the row's one keyboard stop; the whole row reacts to the mouse too) or
  at the end of the row's second line on phones.
- Going through periods is one control (`ui/WeekPager`): two arrows that stay in place,
  the dates between them, and the way back to now.

## Overlays

One surface per job, never one on another. A confirmation that follows a menu item or a
panel closes that surface first, then opens; focus returns to the trigger.

- **Popover** (`ui/Popover`): short choices, the account menu, row actions. Native
  `popover="auto"`, 4px under the trigger (CSS anchor positioning, with a rect-based
  fallback), flips up near the bottom edge, one soft shadow (`shadow-popover`), fades in
  and out. The trigger is a real button with a visible box and looks pressed while the
  popover is open. Links and buttons only, no `role="menu"`.
- **Select** (`ui/Select`): one choice from a list, always a native `<select>` in our
  box. With a mouse its list looks like a popover where the browser can style it (Chrome
  and Edge 135, Safari 27); phones, tablets and Firefox show their own list. It never
  takes the width of its longest option: give a toolbar select a width.
- **EditPanel** (`ui/EditPanel`): multi-field editing and contextual detail. ≥1280px
  over the side-panel column (up to 440px), 768-1279px a 400px right drawer with the
  list still visible, phones a full screen with "Terug" and the title. A tap outside
  closes it; with something filled in that is not saved it asks first (owner,
  2026-12-30). `wide` gives room for an example beside the form (what a kiosk shows).
  One choice plus a warning is edited inline instead (EmployeeStatute, RejectRequest).
- **Modal** (`ui/Modal`): a short focused task: PIN, pairing code, offboarding decision.
  **Alert**: a yes/no with consequences. No bottom sheets, grabbers or drag. All three
  close through `ui/useModalDialog`: they fade out, and what comes next (a message on
  the page) shows only once they are gone.
- Choices inside a form or a wizard are rows with a round mark in front, empty or
  filled, so every option looks like one. No tick at the end of a row.

- **Time** (`ui/TimeInput`): always 24 hours. Typing "830" is enough; the clock button
  opens a panel with the hours and every five minutes. Never the browser's own time
  field: it follows the language of the computer (AM/PM).

## Lists (search, filter, sort)

One toolbar (`components/ui/ListToolbar`) for every operational list: segment tabs above
it, then a search field, the site select and a "Filters" button with a count (extra
criteria open inline, no modal), removable chips with "Wis filters", a polite result
count and a sort (a labelled select on phones, `aria-sort` header buttons on tables).
Results stay visible while the server updates. "Meer tonen" pages by a `meer` count;
filters run in the query before the limit, with an id tie-breaker. An empty list, an
empty search and an empty filter are different states, each with its own way out. A
filter offers only what this viewer can know (a site manager cannot see who has a
login). Tables follow the width of their own container, not of the window.

A decision on a card (approve, refuse) happens in place: errors show in the card with
what was typed still there, then one line above the list says what was done and the
focus goes to the next one.

Privacy: the URL carries structured values only (site id, status word, segment, sort,
dates, category), parsed through `lib/list/filter-state.ts`. There is no free-text field
kind: names, e-mails, codes and reasons stay in client state.

## Loading

- A skeleton has the geometry of the page it becomes: same wrappers, columns,
  breakpoints, row heights, toolbar and side panel, so nothing shifts when data arrives.
  Rows fill the first viewport and never pretend to be a count.
- Placeholders are `bg-line` blocks shaped like what they replace; real surfaces (cards,
  table headers, field outlines) and static headings render as themselves, from the same
  class constants.
- One pulse per loading region (`SkeletonRegion`), not per element. It fades in after
  150ms so a fast navigation never flashes it; under reduced motion it just shows.
- Neutral only: no status colours, no numbers, no clock button (reserve its 72px box).
  No side stripes.
- One `role="status"` with "Bezig met laden" per independently loading region; the rest
  is `aria-hidden`. A list that refetches stays visible with `aria-busy`.
- `loading.tsx` per route, in a route group where a folder also has deeper pages:
  `(vandaag)`, `(overzicht)`, `(lijst)`, `(klok)`. Otherwise those pages show the
  skeleton of their parent first. A page streams a part under its own `Suspense` only
  when that part owns its read and nothing below it moves, inside a `PartBoundary`: one
  failed block says so and can be tried again, the page stays. Auth and permission gates
  always come first.

## Accessibility (non-negotiable)

Text contrast ≥4.5:1 (lime is only a background with `forest-deep` text, or a non-text
dot); status never by colour alone; real buttons/labels; targets ≥48px, primary clock
action ≥72px; reduced motion respected; no inline styles (CSP), so timeline positions
use CSS variables set through the existing nonce-safe approach or SVG attributes.
