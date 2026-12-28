/**
 * The click-or-key report of an open `/manage` page (`ReportActivity`). The proxy does
 * the work, with the same checks as for a navigation: a valid session, a fresh second
 * factor and an idle clock that has not run out. Nothing is read or answered here.
 */
export function POST(): Response {
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
