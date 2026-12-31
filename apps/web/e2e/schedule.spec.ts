import { expect, test, type Browser, type Page } from "@playwright/test";

import {
  collectConsoleErrors,
  loginWithEmailCode,
  resetFactors,
  totp,
} from "./support";

/**
 * Schedule journey: a manager sets today's block for an employee's weekly
 * schedule (`rpc_set_schedule`), valid from today, and the employee sees it
 * both on `/app` ("Gepland") and on `/app/uren` ("Mijn rooster").
 * Reuses the manager TOTP enrolment pattern from `manager-journey.spec.ts`,
 * with separate browser contexts per actor. Idempotent: schedule versions
 * append, so running this again just appends a newer version with the same
 * block — the assertions only care about the version in force today.
 */
const EMPLOYEE = "schedule-e2e@demo.test";
const EMPLOYEE_NAME = "Sam Testrooster";
const MANAGER = "manager-e2e@demo.test";

const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

/** Today's date key (YYYY-MM-DD) in Brussels local time. */
function todayDateKey(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(
    new Date(),
  );
}

/**
 * Today's schedule day key (mon-sun). `todayDateKey()` is already a plain
 * Brussels-local calendar date, so parsing it as UTC and reading the UTC
 * weekday back out is safe (no timezone conversion left to do).
 */
function todayDayKey(): (typeof DAY_KEYS)[number] {
  return DAY_KEYS[new Date(`${todayDateKey()}T00:00:00Z`).getUTCDay()]!;
}

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

async function newActorPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  return context.newPage();
}

/** Sets today's hours through "Deze dag aanpassen" on the person page (first row = today). */
async function setTodayHours(page: Page, start: string, end: string): Promise<void> {
  await page
    .getByRole("button", { name: /^Deze dag aanpassen/ })
    .first()
    .click();
  const sheet = page.getByRole("dialog", { name: "Deze dag aanpassen" });
  // A day that is off has no block yet; otherwise the existing block is edited.
  if ((await sheet.locator("input[data-time]").count()) === 0) {
    await sheet.getByRole("button", { name: "Uren toevoegen" }).click();
  }
  await sheet.getByLabel("Begintijd 1").fill(start);
  await sheet.getByLabel("Eindtijd 1").fill(end);
  await sheet.getByRole("button", { name: "Deze uren opslaan" }).click();
  await expect(sheet).toBeHidden({ timeout: 15_000 });
}

async function enrolManagerTotp(page: Page): Promise<void> {
  await resetFactors(MANAGER);
  await loginWithEmailCode(page, MANAGER);
  await expect(page).toHaveURL(/\/manage\/beveiliging\/instellen$/);
  await button(page, "Start met instellen").click();
  await expect(page.getByRole("img", { name: /QR-code/ })).toBeVisible();
  const secret = (await page.getByTestId("totp-secret").innerText()).replace(/\s/g, "");
  await page.getByLabel("Code uit je app").fill(totp(secret));
  await button(page, "Bevestig en ga verder").click();
  await expect(page).toHaveURL(/\/manage$/, { timeout: 15_000 });
}

test("manager sets today's schedule block, employee sees it", async ({ browser }) => {
  test.setTimeout(150_000);
  const managerPage = await newActorPage(browser);
  const managerErrors = collectConsoleErrors(managerPage);
  const day = todayDayKey();
  const today = todayDateKey();

  await enrolManagerTotp(managerPage);
  await managerPage.goto("/manage/team");
  await managerPage.getByRole("link", { name: EMPLOYEE_NAME }).click();
  await expect(managerPage).toHaveURL(/\/manage\/medewerker\/.+/);

  await managerPage.getByRole("link", { name: "Rooster aanpassen" }).click();
  await expect(managerPage).toHaveURL(
    /\/manage\/medewerker\/[^/]+\/rooster(\?van=[a-z]+)?$/,
  );

  // Idempotent across runs: only add a first block if the day doesn't
  // already have one from an earlier run (a fresh version always starts
  // from the current one), then (re)set its times either way.
  const dayRow = managerPage.getByTestId(`schedule-day-${day}`);
  // The page slides in: count the day's fields only once the editor is there.
  await expect(dayRow).toBeVisible();
  if ((await dayRow.locator("input[data-time]").count()) === 0) {
    await dayRow.getByRole("button", { name: "Blok toevoegen" }).click();
  }
  await dayRow.locator(`#schedule-${day}-0-start`).fill("08:00");
  await dayRow.locator(`#schedule-${day}-0-end`).fill("16:00");

  await managerPage.getByLabel("Geldig vanaf").fill(today);
  await button(managerPage, "Rooster opslaan").click();
  await expect(managerPage.getByText("Het rooster is opgeslagen.")).toBeVisible({
    timeout: 15_000,
  });
  // A day arrangement for today (left by another test or run) survives a new weekly
  // version, and the editor says so. Then today's hours are set through that day
  // arrangement, so this test gives the same result on a shared database.
  if (await managerPage.getByText(/^Let op: voor .* aparte dagregeling\.$/).count()) {
    await managerPage.goBack();
    await setTodayHours(managerPage, "08:00", "16:00");
  }

  // On paper, for who has no login: the coming weeks and every saved version.
  await managerPage.goto(
    managerPage.url().replace(/(\/medewerker\/[^/?]+).*$/, "$1/rooster/bericht"),
  );
  await expect(managerPage.getByRole("heading", { level: 1 })).toHaveText("Rooster");
  await expect(managerPage.getByText("08:00–16:00").first()).toBeVisible();
  await expect(
    managerPage.getByRole("table", { name: "Alle versies van dit rooster" }),
  ).toContainText("08:00–16:00");

  // The team's schedule, to print or for Excel, and the change in the panel of Week.
  await managerPage.goto("/manage/meer/exports/rooster");
  await expect(
    managerPage.getByRole("row", { name: new RegExp(EMPLOYEE_NAME) }),
  ).toContainText("08:00–16:00");
  const excel = await managerPage.request.get(
    (await managerPage
      .getByRole("link", { name: "Download voor Excel" })
      .getAttribute("href"))!,
  );
  expect(excel.status()).toBe(200);
  expect(await excel.text()).toContain(EMPLOYEE_NAME);
  await managerPage.goto("/manage/week");
  await managerPage.getByRole("button", { name: /^Wijzigingen/ }).click();
  await expect(
    managerPage
      .getByRole("dialog", { name: "Wijzigingen deze week" })
      .getByText(EMPLOYEE_NAME)
      .first(),
  ).toBeVisible();

  // The employee sees today's block on the clock screen and in "Mijn uren".
  const employeePage = await newActorPage(browser);
  const employeeErrors = collectConsoleErrors(employeePage);
  await loginWithEmailCode(employeePage, EMPLOYEE);
  await expect(employeePage).toHaveURL(/\/app$/);
  await expect(employeePage.getByText("Gepland 08:00–16:00")).toBeVisible();

  await employeePage.goto("/app/uren");
  await expect(
    employeePage.getByRole("heading", { name: "Mijn rooster" }),
  ).toBeVisible();
  // Earlier runs on other weekdays leave the same block on those days too
  // (versions keep the previous pattern), so this week can list it more than
  // once. Today's block is already proven by "Gepland …" on the clock screen.
  await expect(
    employeePage.getByTestId("schedule-this-week").getByText("08:00–16:00").first(),
  ).toBeVisible();

  expect(managerErrors).toEqual([]);
  expect(employeeErrors).toEqual([]);
});

test("manager makes today a day off, the employee sees no plan and Vandaag has no 'Nog niet gestart'", async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const managerPage = await newActorPage(browser);
  const managerErrors = collectConsoleErrors(managerPage);
  const day = todayDayKey();
  const today = todayDateKey();

  await enrolManagerTotp(managerPage);
  await managerPage.goto("/manage/team");
  await managerPage.getByRole("link", { name: EMPLOYEE_NAME }).click();
  await expect(managerPage).toHaveURL(/\/manage\/medewerker\/.+/);
  const personUrl = managerPage.url();

  // A plan from 00:01 today makes the person "planned" for the whole day
  // regardless of the time the test runs; then today is made free.
  await managerPage.getByRole("link", { name: "Rooster aanpassen" }).click();
  const dayRow = managerPage.getByTestId(`schedule-day-${day}`);
  await expect(dayRow).toBeVisible();
  if ((await dayRow.locator("input[data-time]").count()) === 0) {
    await dayRow.getByRole("button", { name: "Blok toevoegen" }).click();
  }
  await dayRow.locator(`#schedule-${day}-0-start`).fill("00:01");
  await dayRow.locator(`#schedule-${day}-0-end`).fill("00:30");
  await managerPage.getByLabel("Geldig vanaf").fill(today);
  await button(managerPage, "Rooster opslaan").click();
  await expect(managerPage.getByText("Het rooster is opgeslagen.")).toBeVisible({
    timeout: 15_000,
  });

  await managerPage.goBack();
  await managerPage
    .getByRole("button", { name: /^Deze dag aanpassen/ })
    .first()
    .click();
  await button(managerPage, "Maak deze dag vrij").click();
  // Closed means saved: leaving earlier breaks off the saving.
  await expect(
    managerPage.getByRole("dialog", { name: "Deze dag aanpassen" }),
  ).toBeHidden({ timeout: 15_000 });

  // Vandaag: no 'Nog niet gestart' for this person any more.
  await managerPage.goto("/manage");
  // Only this one: near midnight the made-up plans of others can be of today as well.
  const onBoard = managerPage
    .getByRole("button")
    .filter({ hasText: EMPLOYEE_NAME, visible: true });
  await expect(onBoard.first()).toBeVisible();
  await expect(onBoard.filter({ hasText: /Nog niet gestart/ })).toHaveCount(0);

  // The employee sees no plan today.
  const employeePage = await newActorPage(browser);
  const employeeErrors = collectConsoleErrors(employeePage);
  await loginWithEmailCode(employeePage, EMPLOYEE);
  await expect(employeePage).toHaveURL(/\/app$/);
  await expect(employeePage.getByText(/Gepland \d/)).toHaveCount(0);

  // Leave the shared database as the other schedule test expects it: today planned again.
  await managerPage.goto(personUrl);
  await setTodayHours(managerPage, "08:00", "16:00");

  expect(managerErrors).toEqual([]);
  expect(employeeErrors).toEqual([]);
});
