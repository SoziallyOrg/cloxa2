import { expect, test, type Page } from "@playwright/test";

import { collectConsoleErrors, loginWithEmailCode } from "./support";

/**
 * Employee day: clock in, break, clock out, see the shift in "Mijn uren",
 * ask for a correction and see it pending in "Vragen". Repeatable: it first
 * clocks the employee out if a previous run left them working, and withdraws
 * its own leftover requests (so the pending cap is never reached).
 */
const EMPLOYEE = "jan@demo.test";
const REASON_PREFIX = "E2E-test";
const TIME = /\d{1,2}[:.]\d{2}/;

// After a clock action: the server round trip plus the 2.5 s confirmation.
const SETTLED = { timeout: 15_000 };

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

/** Brings the employee to "off", whatever state an earlier run left behind. */
async function ensureOff(page: Page): Promise<void> {
  const start = button(page, "Start werk");
  const stop = button(page, "Stop werk");
  const endBreak = button(page, "Verder werken");
  const forgotten = button(page, "Stop nu en geef eindtijd door");
  await expect(start.or(stop).or(endBreak).or(forgotten)).toBeVisible();
  if (await forgotten.isVisible()) {
    // A crashed run left the shift open for days. Stopping is live at once;
    // the form for the real end time that follows is not needed here.
    await forgotten.click();
    await expect(page).toHaveURL(/\/app\/vragen\/nieuw/, SETTLED);
    await page.goto("/app");
    await expect(start).toBeVisible(SETTLED);
  }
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

async function withdrawLeftovers(page: Page): Promise<void> {
  await page.goto("/app/vragen");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Vragen");
  const leftovers = page
    .getByRole("main")
    .getByRole("listitem")
    .filter({ hasText: REASON_PREFIX })
    .filter({ hasText: "In behandeling" });
  // A question opens in a sheet; withdrawing happens there.
  for (let count = await leftovers.count(); count > 0; count -= 1) {
    await leftovers.first().getByRole("button").click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Intrekken", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(leftovers).toHaveCount(count - 1);
  }
}

test("employee clocks a shift with a break, sees it in Mijn uren and asks for a correction", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const consoleErrors = collectConsoleErrors(page);
  const reason = `${REASON_PREFIX} ${Date.now()}`;

  await loginWithEmailCode(page, EMPLOYEE);
  await expect(page).toHaveURL(/\/app$/);
  await withdrawLeftovers(page);

  await page.goto("/app");
  await ensureOff(page);
  await expect(button(page, "Start werk")).toBeVisible();

  // Clock in: the confirmation, then the working state from the server.
  await button(page, "Start werk").click();
  await expect(page.getByRole("status")).toContainText("Gestart om", SETTLED);
  await expect(page.getByText("Je werkt", { exact: true })).toBeVisible(SETTLED);
  // The ring says "sinds 08:02"; "Vandaag" lists Gestart and Pauze: geen.
  const since = page.getByText(/^sinds \d{1,2}[:.]\d{2}$/);
  await expect(since).toBeVisible(SETTLED);
  const startedAt = TIME.exec(await since.innerText())![0];

  await button(page, "Pauze nemen").click();
  await expect(page.getByText("Je bent op pauze", { exact: true })).toBeVisible(
    SETTLED,
  );
  await expect(page.getByText(/^sinds \d{1,2}[:.]\d{2}$/)).toBeVisible();
  await button(page, "Verder werken").click();
  await expect(button(page, "Stop werk")).toBeVisible(SETTLED);
  await button(page, "Stop werk").click();
  await button(page, "Ja, stop werk").click();
  const stopped = page.getByRole("status").filter({ hasText: "Gestopt om" });
  await expect(stopped).toBeVisible(SETTLED);
  const stoppedAt = TIME.exec(await stopped.innerText())![0];
  await expect(button(page, "Start werk")).toBeVisible(SETTLED);
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);

  // Mijn uren: newest first, with a week total; the newest shift is the one
  // just made, closed, and starts when the clock said it did.
  await page.getByRole("link", { name: "Uren", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/uren$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Mijn uren");
  await expect(page.getByText("Totaal deze week", { exact: true })).toBeVisible();
  await expect(page.getByText("indicatief", { exact: true })).toBeVisible();

  // The week switcher works: the previous week shows another range.
  const weekSwitcher = page.getByRole("navigation", { name: "Kies een week" });
  const weekLabel = weekSwitcher.locator("p");
  const currentWeekLabel = await weekLabel.innerText();
  await weekSwitcher.getByRole("link", { name: "Vorige week" }).click();
  await expect(page).toHaveURL(/\/app\/uren\?week=\d{4}-\d{2}-\d{2}$/);
  await expect(weekLabel).not.toHaveText(currentWeekLabel);
  await weekSwitcher.getByRole("link", { name: "Deze week" }).click();
  await expect(weekLabel).toHaveText(currentWeekLabel);

  // Days, newest first: today's row. A phone shows "08:02–16:31", the desktop
  // table has Start and Einde columns, so check the two times.
  const newest = page
    .getByRole("main")
    .getByRole("list", { name: "Je uren per dag" })
    .getByRole("listitem")
    .first();
  await expect(newest).toContainText(startedAt);
  await expect(newest).toContainText(stoppedAt);

  // The day's detail opens in the side panel (desktop) or a sheet, with "Klopt er iets niet?".
  await newest.getByRole("button").click();
  const detail = page
    .getByRole("dialog")
    .or(page.getByRole("complementary", { name: "Details" }));
  await expect(detail).toContainText(`${startedAt}–${stoppedAt}`);

  // Correction, in three steps: the clock-out "does not belong here".
  await detail.getByRole("link", { name: "Klopt er iets niet?" }).click();
  await expect(page).toHaveURL(/\/app\/vragen\/nieuw\?datum=\d{4}-\d{2}-\d{2}&dienst=/);
  await expect(page.getByText("Stap 1 van 3").filter({ visible: true })).toBeVisible();
  await button(page, "Deze registratie hoort er niet bij").click();
  await button(page, "Volgende").click();

  await expect(page.getByText("Stap 2 van 3")).toBeVisible();
  // Started from the shift: its day is chosen, and what can go is its pause, the
  // stop just pressed, or all of it.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Welke registratie?",
  );
  const targets = page.getByRole("main").getByRole("list").getByRole("button");
  await expect(targets).toHaveCount(3);
  await button(page, `Gestopt met werken om ${stoppedAt}`).click();
  await button(page, "Volgende").click();

  await expect(page.getByText("Stap 3 van 3")).toBeVisible();
  // The browser's own back and forward move between the steps; answers stay.
  await page.goBack();
  await expect(page.getByText("Stap 2 van 3")).toBeVisible();
  await expect(button(page, "Volgende")).toBeEnabled();
  await page.goBack();
  await expect(page.getByText("Stap 1 van 3").filter({ visible: true })).toBeVisible();
  await page.goForward();
  await page.goForward();
  await expect(page.getByText("Stap 3 van 3")).toBeVisible();
  await page.getByLabel(/^Reden/).fill(reason);
  await expect(page.getByRole("region", { name: "Controleer je vraag" })).toContainText(
    reason,
  );
  await button(page, "Versturen").click();
  await expect(page.getByRole("status")).toHaveText("Je vraag is verstuurd.");

  // Vragen: the request is pending; withdrawing it keeps the next run clean.
  await page.getByRole("link", { name: /^Vragen/ }).click();
  await expect(page).toHaveURL(/\/app\/vragen$/);
  const request = page
    .getByRole("main")
    .getByRole("listitem")
    .filter({ hasText: reason });
  await expect(request).toContainText("In behandeling");
  await request.getByRole("button").click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText(reason);
  await sheet.getByRole("button", { name: "Intrekken", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // The list toolbar has a status line of its own (the count).
  await expect(
    page.getByRole("status").filter({ hasText: "Je vraag is ingetrokken." }),
  ).toBeVisible();
  await expect(request).toContainText("Ingetrokken");

  expect(consoleErrors).toEqual([]);
});

test("employee forgot to clock out: stops now, then sends the real end time", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const reason = `${REASON_PREFIX} vergeten ${Date.now()}`;

  await loginWithEmailCode(page, EMPLOYEE);
  await expect(page).toHaveURL(/\/app$/);
  await withdrawLeftovers(page);
  await page.goto("/app");
  await ensureOff(page);

  await button(page, "Start werk").click();
  await expect(page.getByText("Je werkt", { exact: true })).toBeVisible(SETTLED);
  // The adjusted time must be after the clock-in: wait for the next minute.
  await page.waitForTimeout(65_000);

  // The browser clock runs 17 hours ahead: the open shift looks forgotten.
  await page.clock.install({ time: new Date(Date.now() + 17 * 3600 * 1000) });
  await page.goto("/app");
  await expect(page.getByText("Vergeten uit te klokken?")).toBeVisible(SETTLED);
  // One obvious action: no Stop werk or Pauze next to it.
  await expect(button(page, "Stop werk")).toHaveCount(0);
  await button(page, "Stop nu en geef eindtijd door").click();

  await expect(page).toHaveURL(
    /\/app\/vragen\/nieuw\?datum=\d{4}-\d{2}-\d{2}&dienst=.+&target=[0-9a-f-]{36}$/,
    SETTLED,
  );
  await expect(page.getByText("Stap 2 van 3")).toBeVisible();
  const now = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Brussels",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date());
  await page.getByLabel("Juiste tijd").fill(now);
  await button(page, "Volgende").click();
  await page.getByLabel(/^Reden/).fill(reason);
  await button(page, "Versturen").click();
  await expect(page.getByRole("status")).toHaveText("Je vraag is verstuurd.");
  // The page still refreshes: in Firefox and Safari's engine, Next loads it again when
  // that is broken off, in the middle of the next step.
  await page.waitForLoadState("networkidle");

  // The stop is live: the state is off, and the request waits in Vragen.
  await page.goto("/app");
  await expect(button(page, "Start werk")).toBeVisible(SETTLED);
  await page.waitForLoadState("networkidle");
  await page.goto("/app/vragen");
  const request = page
    .getByRole("main")
    .getByRole("listitem")
    .filter({ hasText: reason });
  await expect(request).toContainText("In behandeling");
  await request.getByRole("button").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Intrekken", exact: true })
    .click();
  await expect(request).toContainText("Ingetrokken");
});

test("employee downloads their own month as CSV: named for the shift's month, only their rows", async ({
  page,
}) => {
  test.setTimeout(60_000);

  await loginWithEmailCode(page, EMPLOYEE);
  await expect(page).toHaveURL(/\/app$/);
  await ensureOff(page);

  // A fresh shift, so the file must contain a row we just made.
  await button(page, "Start werk").click();
  const since = page.getByText(/^sinds \d{1,2}[:.]\d{2}$/);
  await expect(since).toBeVisible(SETTLED);
  const [hours = "", minutes = ""] = TIME.exec(await since.innerText())![0].split(
    /[:.]/,
  );
  await button(page, "Stop werk").click();
  await button(page, "Ja, stop werk").click();
  await expect(button(page, "Start werk")).toBeVisible(SETTLED);

  // The month the shift belongs to, in Brussels time (as the export names it).
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Brussels" }).format(
    new Date(),
  );
  const month = day.slice(0, 7);

  await page.goto("/app/uren");
  const downloading = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Download mijn uren (voor Excel)", exact: true })
    .click();
  const download = await downloading;

  expect(download.suggestedFilename()).toMatch(
    new RegExp(`^mijn-uren_[a-z0-9-]+_${month}\\.csv$`),
  );

  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Uint8Array));
  const csv = Buffer.concat(chunks).toString("utf8");
  const [, ...dataLines] = csv
    .replace(/^\uFEFF/, "")
    .trim()
    .split(/\r?\n/);

  // The just-clocked shift: its day and local start time.
  expect(csv).toContain(`${day};`);
  expect(csv).toContain(`${day} ${hours.padStart(2, "0")}:${minutes}`);

  // Every row has the same employee (code + name columns): nobody else's hours.
  const people = new Set(dataLines.map((l) => l.split(";").slice(1, 3).join(";")));
  expect(dataLines.length).toBeGreaterThan(0);
  expect(people.size).toBe(1);
});
