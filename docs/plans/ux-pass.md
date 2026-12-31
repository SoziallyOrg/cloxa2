# UX pass after the pilot build (2026-12-15)

Source: external Codex review (gpt-6.3-astra), checked against the code, plus the
owner's own observations: rough page transitions, iOS-like menus and back navigation,
modals where a dropdown or panel fits, no common list filter, skeletons that don't match
the page. The owner asked for all phases to run without asking him in between.

## Phases (in order)

0. **Review bug fixes** (P51): rejection note kept per request, invite form reset,
   correction preview shift association, no names in audit URLs, org filter on the
   agency list, clock confirmation shows server time.
1. **Calm shell + own navigation** (P52):
   - Motion:
     - No page slides. Remove PUSH/POP, the ViewTransition directions and their
       keyframes.
     - Four motion tokens: feedback 100ms, popover 120ms, panel 180ms, confirmation
       200ms, with ease-enter and ease-exit curves.
     - No press-scale on rows or navigation; only large action buttons keep a subtle
       press.
     - Static segmented selection (no sliding thumb).
     - No pull-to-refresh; a "Vernieuwen" button with the last-updated time instead.
     - A Cloxa ring+dot loading indicator instead of the iOS spinner.
     - Only the current timeline edge pulses.
     - Wizard steps don't slide; focus moves to the new step heading.
   - Layout: the side-panel column is reserved from the first render on the routes that
     use it, and `scrollbar-gutter: stable` is set.
   - Back navigation:
     - Phone: a plain "← Terug naar {plek}" text link.
     - Desktop: breadcrumbs.
     - Returning keeps the place you came from (same week, site and filter), via the
       allowlisted return targets in `lib/manage/correction-link.ts`.
   - Lists: no iOS-Settings inset groups and no chevrons on every row. Navigation is
     shown as task cards (icon, title, one line of text).
   - Meer and the employee's Instellingen become a task directory:
     - Meer sections: Uren en controle · Organisatie · Documenten · Mijn account ·
       Afmelden.
     - Two columns on desktop, one on phone.
2. **Overlays** (P53):
   - An anchored popover for short choices: site filter, account menu, row actions.
   - A side panel for detail and editing.
   - A modal only for confirmations and focused forms.
   - No draggable sheets with a grabber.
   - Radio controls instead of checkmark rows.
3. **One list toolbar** (P54): search, status and site filters in the URL, without names
   or free text in URLs. Used on Team, Vragen, Week, Exports and Audit. The attention
   counts on Vandaag become one number that you can click.
4. **Performance** (P55): one batched, scoped schedule read for Vandaag and Week, no
   request waterfalls, paging before enrichment.
5. **Skeletons last** (P56): per route, built from the real layout primitives, with the
   real number of rows, no layout shift, and smaller Suspense boundaries.

Every phase gets the gated checks plus screenshots; I review the screenshots before
merging. Codex's full report is in the session scratchpad and is not committed.
