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
  the secondary button.
- **Role switch**: a two-segment toggle "Mijn klok | Beheer". Shown only when the user
  has both an employee record and a manager/admin/owner role. Phone: top right of every
  top-level screen. Desktop: top of the sidebar. Plain links (`/app`, `/manage`).
- **Clock bar**: whenever the user is clocked in (working or on pause) and is NOT on the
  Klok screen: a forest block with small CRing, "Jij werkt" + running time, and buttons
  Pauze / Stop werk (on pause: "Verder werken" / Stop werk; block turns amber). Phone:
  docked above the tab bar. Desktop: docked at the bottom of the sidebar. Stop werk asks
  for one confirmation.
- **Status group header**: a small coloured bar ("Aan het werk 4") above its rows.
- **Day timeline**: one row per person: name, a rounded track 06:00–18:00 (window widens
  for early/late/overnight work) with a forest bar, amber pause segments, grey for
  finished, dashed outline for planned, red for attention; hours worked and a short
  status on the right; a vertical "now" line with a forest pill "● 12:14".
- **Was / Wordt**: correction requests show two tiles, "Was" on white and "Wordt" on
  forest, then Goedkeuren (forest) and Weigeren (outline).
- **Buttons**: primary action lime on forest surfaces, forest on light surfaces;
  secondary = outline (`line`) on light, `white/14%` on forest; destructive = `danger`.
- **Tab bar** (phone): white, 4 items, the active one is a forest rounded tile with
  white text. Icon + word.
- **Toggle / tabs**: `#E6E9DF` container, 14px radius, the active segment a white tile.

## Layout

### Phone (<768px)

Top row = logo left, role switch right. Content on `paper` with white cards. Clock bar
(if any) above the tab bar. Manager lists are grouped under status group headers; each
person row shows a mini timeline bar.

### Desktop (≥1024px sidebar; side panel docked only ≥1280px)

768–1023px: the sidebar collapses to icons. Below 1280px there is no docked side panel:
the main column keeps the full width and the panel content opens in an EditPanel (a
400px drawer from 768px, a full screen below) when a row is chosen (Vandaag also has an
"Aanvragen n" button in the title row that opens it on that tab). The same rule holds
for Team, Aanvragen and Uren.

Three columns:

1. **Sidebar** (244px, white): logo, role switch, navigation (active = forest tile),
   clock bar docked at the bottom.
2. **Main** (fluid, `paper`): title row with page actions on the right, then content
   built for width: stat blocks in a row, timeline, real tables with columns (Team,
   Uren, Exports, Activiteitenlog, Kiosks), forms in two columns at most 720px wide.
3. **Side panel** (330px, white, ≥1280px only): context for the selection. On Vandaag it
   has two tabs, "Medewerker" (selected person: clock block with CRing, today's events,
   indicative week totals, actions) and "Aanvragen n" (Was/Wordt cards, attention
   items). On table pages it shows the selected row's detail instead of navigating away.
   With nothing selected it shows a short hint, or the pending requests when there are
   any.

The employee area on desktop uses the same shell: sidebar (Klok, Uren, Vragen, Ik), main
with the status hero as a card next to today's/this week's facts, no stretched phone
column.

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
  and two curves (`--ease-enter`, `--ease-exit`). Nothing else moves.
- Only the large clock buttons scale on press (`pressable-large`); rows, links and
  navigation only dim. Selection (segments, tabs, switch) changes colour at once.
- No pull-to-refresh: a "Vernieuwen" button with "Bijgewerkt om {time}" in the header.
- Back: phone is a text link "Terug naar {plek}", desktop (xl) is a breadcrumb. Return
  context is an allowlisted word (`?van=vandaag|week|team`) plus a validated week, site
  or filter (`lib/manage/correction-link.ts`), never a URL, name or free text.
- Navigation lists are task cards (icon, title, one line), not inset groups; a chevron
  only on a row that goes to another screen, an action label ("Wijzigen") otherwise.
- The detail column never stands empty. Vandaag always fills it and reserves it from the
  first render (`usesSidePanel`); Team, Vragen and Uren show it only once a row is
  chosen, so the list has the full width until then. A chosen column has a heading and
  "Sluiten", like the drawer on smaller screens; only Vandaag's column is `pinned`.
- A dropdown (Popover) sits 4px from its trigger, and the trigger looks pressed while it
  is open. Triggers are real buttons with a visible box, never bare text.

## Overlays

One surface per job, never one on another. A confirmation that follows a menu item or a
panel closes that surface first, then opens; focus returns to the trigger.

- **Popover** (`ui/Popover`): short choices, the account menu, row actions. Native
  `popover="auto"`, anchored under the trigger (CSS anchor positioning, with a
  rect-based fallback), flips up near the bottom edge. Links and buttons only, no
  `role="menu"`. A single choice list may be a native `<select>` (site filter).
- **EditPanel** (`ui/EditPanel`): multi-field editing and contextual detail. ≥1280px
  over the side-panel column (up to 440px), 768-1279px a 400px right drawer with the
  list still visible, phones a full screen with "Terug" and the title. A tap outside
  never closes it. One choice plus a warning is edited inline instead (EmployeeStatute,
  RejectRequest).
- **Modal** (`ui/Modal`): a short focused task: PIN, pairing code, offboarding decision.
  **Alert**: a yes/no with consequences. No bottom sheets, grabbers or drag.

## Lists (search, filter, sort)

One toolbar (`components/ui/ListToolbar`) for every operational list: segment tabs above
it, then a search field, the site select and a "Filters" button with a count (extra
criteria open inline, no modal), removable chips with "Wis filters", a polite result
count and a sort (a labelled select on phones, `aria-sort` header buttons on tables).
Results stay visible while the server updates. "Meer tonen" pages by a `meer` count;
filters run in the query before the limit, with an id tie-breaker. An empty list and an
empty search result are different states.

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
- `loading.tsx` per route; a page streams a part under its own `Suspense` only when that
  part owns its read. Auth and permission gates always come first.

## Accessibility (non-negotiable)

Text contrast ≥4.5:1 (lime is only a background with `forest-deep` text, or a non-text
dot); status never by colour alone; real buttons/labels; targets ≥48px, primary clock
action ≥72px; reduced motion respected; no inline styles (CSP), so timeline positions
use CSS variables set through the existing nonce-safe approach or SVG attributes.
