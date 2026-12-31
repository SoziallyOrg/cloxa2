import { expect, test, type Browser, type Page } from "@playwright/test";

import {
  collectConsoleErrors,
  loginWithEmailCode,
  resetFactors,
  totp,
} from "./support";

/**
 * Manager journey: an employee requests a correction, the manager approves
 * it in Aanvragen and sees the "aangepast" shift on the employee's detail
 * page, then invites and revokes a new team member. Reuses the manager
 * login + TOTP enrolment from `manager.spec.ts`'s pattern. Idempotent: it
 * withdraws its own leftover requests first and always revokes the
 * invitation it creates.
 */
// journey-e2e is used only by this spec, so other specs can't leave events
// that collide with the "forgot to clock in" correction below (clock events
// are append-only). Not a human demo account, unlike els@demo.test.
const EMPLOYEE = "journey-e2e@demo.test";
const EMPLOYEE_NAME = "Jef Journeytest";
const MANAGER = "manager-e2e@demo.test";
const REASON_PREFIX = "E2E-manager-test";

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
    await expect(page).toHaveURL(/\/app\/vragen\/nieuw/, { timeout: 15_000 });
    await page.goto("/app");
    await expect(start).toBeVisible({ timeout: 15_000 });
  }
  if (await endBreak.isVisible()) {
    await endBreak.click();
    await expect(stop).toBeVisible({ timeout: 15_000 });
  }
  if (await stop.isVisible()) {
    await stop.click();
    await button(page, "Ja, stop werk").click();
    await expect(start).toBeVisible({ timeout: 15_000 });
  }
}

/**
 * The "missed clock-in" must land after the employee's latest event (clock
 * events are append-only, so earlier runs' events stay). The form works in
 * whole minutes, so wait for the next minute boundary and propose that
 * minute: strictly after any event from before the wait, and never in the
 * future.
 */
async function nextMinuteInBrussels(page: Page): Promise<string> {
  const msToBoundary = 60_000 - (Date.now() % 60_000) + 1_000;
  await page.waitForTimeout(msToBoundary);
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Brussels",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date());
}

/** Each actor gets its own browser context, like two separate phones. */
async function newActorPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  return context.newPage();
}

async function withdrawEmployeeLeftovers(page: Page): Promise<void> {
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

async function enrolManagerTotp(page: Page): Promise<void> {
  await resetFactors(MANAGER);
  await loginWithEmailCode(page, MANAGER);
  await expect(page).toHaveURL(/\/manage\/beveiliging\/instellen$/);
  await page.getByRole("button", { name: "Start met instellen" }).click();
  await expect(page.getByRole("img", { name: /QR-code/ })).toBeVisible();
  const secret = (await page.getByTestId("totp-secret").innerText()).replace(/\s/g, "");
  await page.getByLabel("Code uit je app").fill(totp(secret));
  await page.getByRole("button", { name: "Bevestig en ga verder" }).click();
  await expect(page).toHaveURL(/\/manage$/, { timeout: 15_000 });
}

test("manager approves a correction and invites a new team member", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const page = await newActorPage(browser);
  const consoleErrors = collectConsoleErrors(page);
  const reason = `${REASON_PREFIX} ${Date.now()}`;

  // 1. The employee requests a missed clock-in via the UI.
  await loginWithEmailCode(page, EMPLOYEE);
  await expect(page).toHaveURL(/\/app$/);
  await ensureOff(page);
  await withdrawEmployeeLeftovers(page);
  const missedClockIn = await nextMinuteInBrussels(page);

  await page.goto("/app/vragen/nieuw");
  await expect(page.getByText("Stap 1 van 3").filter({ visible: true })).toBeVisible();
  await button(page, "Ik vergat te klokken").click();
  await button(page, "Volgende").click();

  await expect(page.getByText("Stap 2 van 3")).toBeVisible();
  // Started from "Nieuwe vraag": first the day (today is on top), then the moment.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Welke dag?");
  await page.getByRole("button", { name: /^Vandaag, / }).click();
  await button(page, "Begonnen met werken").click();
  await page.getByLabel("Tijdstip").fill(missedClockIn);
  await button(page, "Volgende").click();

  await expect(page.getByText("Stap 3 van 3")).toBeVisible();
  await page.getByLabel(/^Reden/).fill(reason);
  await button(page, "Versturen").click();
  // The correction write (append-only, hash-chained audit row) can take a
  // few seconds against the local Supabase stack.
  await expect(page.getByRole("status")).toHaveText("Je vraag is verstuurd.", {
    timeout: 15_000,
  });

  // 2. The manager works in a separate browser context (their own device).
  const employeePage = page;
  const managerPage = await newActorPage(browser);
  const managerErrors = collectConsoleErrors(managerPage);
  await enrolManagerTotp(managerPage);
  await managerPage.goto("/manage/vragen");
  await expect(managerPage.getByRole("heading", { level: 1 })).toHaveText("Vragen");

  // Desktop: a table of requests; choosing a row puts its detail in the side panel.
  const row = managerPage.getByRole("row").filter({ hasText: EMPLOYEE_NAME });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: EMPLOYEE_NAME }).click();
  const detail = managerPage.getByRole("complementary", { name: "Details" });
  await expect(detail).toContainText(reason);
  await expect(detail).toContainText("Wordt"); // the "was -> wordt" tiles are shown.

  await detail.getByRole("button", { name: "Goedkeuren" }).click();
  await expect(managerPage).toHaveURL(/\/manage\/vragen$/);
  await expect(
    managerPage.getByRole("row").filter({ hasText: EMPLOYEE_NAME }),
  ).toHaveCount(0);

  // 3. The employee's detail page shows the resulting "aangepast" shift.
  await managerPage.goto("/manage/team");
  await managerPage.getByRole("link", { name: EMPLOYEE_NAME }).click();
  await expect(managerPage).toHaveURL(/\/manage\/medewerker\/.+/);
  await expect(managerPage.getByText("aangepast").first()).toBeVisible();

  // 4. Invite a new employee (the form is a sheet from "Uitnodigen"), see
  // them under "Uitgenodigd", then revoke it.
  const newEmail = `e2e-invite-${Date.now()}@demo.test`;
  await managerPage.goto("/manage/team");
  await button(managerPage, "Uitnodigen").click();
  await expect(managerPage.getByRole("dialog")).toBeVisible();
  await managerPage.getByLabel("Naam").fill("E2E Nieuwe Collega");
  await managerPage.getByLabel("E-mailadres").fill(newEmail);
  const [siteCheckbox] = await managerPage.getByRole("checkbox").all();
  await siteCheckbox!.check();
  await button(managerPage, "Uitnodiging versturen").click();
  await expect(managerPage.getByText("De uitnodiging is verstuurd.")).toBeVisible({
    timeout: 15_000,
  });
  await expect(managerPage).toHaveURL(/\/manage\/team\?toon=uitgenodigd/);

  // A table row on desktop, a list item on phones: only one is shown.
  const invitation = () =>
    managerPage
      .getByRole("row")
      .or(managerPage.getByRole("listitem"))
      .filter({ hasText: newEmail })
      .filter({ visible: true });
  const invitationRow = invitation();
  await expect(invitationRow).toBeVisible();
  await invitationRow.getByRole("button", { name: "Intrekken" }).click();
  await managerPage
    .getByRole("alertdialog", { name: "Uitnodiging intrekken?" })
    .getByRole("button", { name: "Intrekken" })
    .click();
  await expect(invitation()).toHaveCount(0, { timeout: 15_000 });

  // 5. The approved "add" correction appends only a clock_in, leaving an
  // open shift. The employee clocks out on their own device, so the next
  // run starts from "off" too (ensureOff also covers a crashed run).
  await employeePage.goto("/app");
  await ensureOff(employeePage);

  expect(consoleErrors).toEqual([]);
  expect(managerErrors).toEqual([]);
});
