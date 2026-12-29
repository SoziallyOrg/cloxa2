import { expect, test, type Page } from "@playwright/test";

import { loginWithEmailCode } from "./support";

/**
 * Offline clocking (ADR 006): a clock-in without a connection is kept on the
 * device, synced once back online, and shows as "offline" in Mijn uren.
 * Repeatable: it first clocks the dedicated employee out if a previous run
 * left them working, and clocks out again at the end.
 */
const EMPLOYEE = "offline-e2e@demo.test";

// A sync or a clock action: the server round trip plus the 2.5 s confirmation.
const SETTLED = { timeout: 20_000 };

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

/** Only the clock on screen: while a page streams in, a hidden copy is there too. */
const working = (page: Page) =>
  page.getByText("Je werkt", { exact: true }).filter({ visible: true });

async function ensureOff(page: Page): Promise<void> {
  const start = button(page, "Start werk");
  const stop = button(page, "Stop werk");
  const endBreak = button(page, "Verder werken");
  await expect(start.or(stop).or(endBreak)).toBeVisible();
  if (await endBreak.isVisible()) {
    await endBreak.click();
    await expect(stop).toBeVisible(SETTLED);
  }
  if (await stop.isVisible()) {
    await stop.click();
    await button(page, "Ja, stop werk").click();
    await expect(start).toBeVisible(SETTLED);
  }
}

test("a clock-in made offline is kept, synced when back online and marked offline", async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);

  await loginWithEmailCode(page, EMPLOYEE);
  await expect(page).toHaveURL(/\/app$/);
  await ensureOff(page);
  await expect(button(page, "Start werk")).toBeVisible();

  // Offline: the button still works and the action waits on the device.
  await context.setOffline(true);
  await expect(page.getByText(/^Geen internet\. Je kunt gewoon klokken/)).toBeVisible();
  await button(page, "Start werk").click();
  await expect(
    page.getByRole("status").filter({ hasText: "Gestart om" }),
  ).toContainText("Bewaard op je toestel, wordt verstuurd zodra je verbinding hebt.");
  await expect(page.getByText("Nog niet verstuurd")).toBeVisible();
  await expect(working(page)).toBeVisible(SETTLED);
  await expect(page.getByText(/^sinds \d{1,2}[:.]\d{2}$/)).toBeVisible();

  // Back online: the queue syncs by itself and the badge goes away.
  await context.setOffline(false);
  await expect(page.getByText("Nog niet verstuurd")).toHaveCount(0, SETTLED);
  await page.reload();
  await expect(working(page)).toBeVisible();
  await expect(button(page, "Stop werk")).toBeVisible();

  // Mijn uren: the open shift carries the offline badge.
  await page.getByRole("link", { name: "Uren", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/uren$/);
  const newest = page
    .getByRole("main")
    .getByRole("list", { name: "Je uren per dag" })
    .getByRole("listitem")
    .first();
  await expect(newest).toContainText("nog bezig");
  // The compact row and the table row are both in the page; one of them is shown.
  await expect(
    newest.getByText("offline", { exact: true }).filter({ visible: true }),
  ).toBeVisible();

  // Clean up: clock out again, online.
  await page.getByRole("link", { name: "Klok" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await ensureOff(page);
  await expect(button(page, "Start werk")).toBeVisible();
});

/** The clock screen the worker keeps for a moment without internet, or "". */
const keptScreen = (page: Page) =>
  page.evaluate(async () => (await (await caches.match("/app"))?.text()) ?? "");

test("another page opened without internet leads to the clock screen as it is now", async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);

  await loginWithEmailCode(page, EMPLOYEE);
  await expect(page).toHaveURL(/\/app$/);
  await ensureOff(page);
  // Not `serviceWorker.ready`: that one waits for the address the tab was opened on.
  await expect
    .poll(() =>
      page.evaluate(
        async () =>
          (await navigator.serviceWorker.getRegistration("/app"))?.active?.state,
      ),
    )
    .toBe("activated");
  // The first visit through the worker keeps the clock screen on the device.
  await page.reload();
  await expect(button(page, "Start werk")).toBeVisible();
  await expect.poll(() => keptScreen(page)).toContain("Start werk");

  // The kept screen follows a press made with a connection.
  await button(page, "Start werk").click();
  await expect(working(page)).toBeVisible(SETTLED);
  await expect.poll(() => keptScreen(page), SETTLED).toContain("Stop werk");

  await context.setOffline(true);
  await page.goto("/app/uren");
  await expect(page).toHaveURL(/\/app$/);
  await expect(button(page, "Stop werk")).toBeVisible();
  await expect(button(page, "Start werk")).toHaveCount(0);
  const banner = page.getByText(/^Geen internet\. Je kunt gewoon klokken/);
  await expect(banner).toContainText(/Laatst bijgewerkt om \d{1,2}[:.]\d{2}\./);

  // Wi-Fi without internet, two minutes later: the browser itself says "online".
  const other = await context.newPage();
  await other.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "onLine", { get: () => true });
    const real = Date.now;
    Date.now = () => real() + 120_000;
  });
  await other.goto("/app");
  await expect(
    other.getByText(/^Cloxa is nu even niet bereikbaar\. Je kunt gewoon klokken/),
  ).toBeVisible();
  await other.close();

  await context.setOffline(false);
  await expect(banner).toHaveCount(0);
  await ensureOff(page);
});

/**
 * Answers the first Server Action POST with `respond` (one-shot), then lets
 * everything through. The live press and the sync both use Server Actions.
 */
async function failFirstAction(
  page: Page,
  respond: Parameters<import("@playwright/test").Route["fulfill"]>[0],
): Promise<void> {
  let used = false;
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (!used && request.method() === "POST" && request.headers()["next-action"]) {
      used = true;
      await route.fulfill(respond);
      return;
    }
    await route.continue();
  });
}

test("a press after a deploy (unknown action) is kept, the page reloads and it syncs", async ({
  page,
}) => {
  test.setTimeout(120_000);

  await loginWithEmailCode(page, EMPLOYEE);
  await expect(page).toHaveURL(/\/app$/);
  await ensureOff(page);

  await failFirstAction(page, {
    status: 404,
    headers: { "x-nextjs-action-not-found": "1" },
    body: "Server action not found.",
  });
  const reloaded = page.waitForEvent("load", SETTLED);
  await button(page, "Start werk").click();
  // The sync may already send it before a badge shows: assert the end state.
  await reloaded;
  await expect(page.getByText("Nog niet verstuurd")).toHaveCount(0, SETTLED);
  await expect(working(page)).toBeVisible(SETTLED);

  await ensureOff(page);
});

test("a 502 on the press keeps it on the device instead of showing an error", async ({
  page,
}) => {
  test.setTimeout(120_000);

  await loginWithEmailCode(page, EMPLOYEE);
  await expect(page).toHaveURL(/\/app$/);
  await ensureOff(page);

  await failFirstAction(page, { status: 502, body: "Bad Gateway" });
  await button(page, "Start werk").click();
  await expect(page.getByText("Er ging iets mis")).toHaveCount(0);
  await expect(page.getByText("Nog niet verstuurd")).toHaveCount(0, SETTLED);
  await expect(working(page)).toBeVisible(SETTLED);

  await ensureOff(page);
});
