/** The download moved out of the /app layout (ADR 016); old bookmarks keep working. */
export function GET(): Response {
  return new Response(null, {
    status: 308,
    headers: { Location: "/mijn-gegevens", "Cache-Control": "no-store" },
  });
}
