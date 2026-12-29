import { expect, test, type Browser, type Page } from "@playwright/test";

import {
  collectConsoleErrors,
  loginWithEmailCode,
  resetFactors,
  totp,
} from "./support";

/**
 * A manager fixes an employee's forgotten clock-out from Vandaag (ADR 010):
 * the correction is saved at once, shows as "aangepast" on the employee's
 * page, and the employee reads it under the clock and in Vragen.
 * The manager's export of the month then carries the correction history
 * (ADR 011): the signed JSON, the corrections file and the signed manifest.
 * Both accounts are reserved for this spec (see dev-seed.ts), so the manager's
 * TOTP factors can be reset and the employee's history is only written here.
 */
const MANAGER = "correctie-manager-e2e@demo.test";
const EMPLOYEE = "correctie-e2e@demo.test";
const EMPLOYEE_NAME = "Cor Correctietest";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

/** Each actor gets its own browser context, like two separate devices. */
async function newActorPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  return context.newPage();
}

/** Brings the employee to "off", whatever state an earlier run left behind. */
async function ensureOff(page: Page): Promise<void> {
  const start = button(page, "Start werk");
  const stop = button(page, "Stop werk");
  const endBreak = button(page, "Verder werken");
  await expect(start.or(stop).or(endBreak)).toBeVisible();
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
 * The form works in whole minutes: wait for the next minute boundary and use
 * that minute, so it lies after the clock-in and never in the future.
 */
async function nextMinuteInBrussels(page: Page): Promise<string> {
  await page.waitForTimeout(60_000 - (Date.now() % 60_000) + 1_000);
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Brussels",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date());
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

test("manager fixes a forgotten clock-out and the employee sees it", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const reason = `E2E-correctie ${Date.now()}`;

  // 1. The employee clocks in and never clocks out.
  const forgetful = await newActorPage(browser);
  await loginWithEmailCode(forgetful, EMPLOYEE);
  await expect(forgetful).toHaveURL(/\/app$/);
  await ensureOff(forgetful);
  await button(forgetful, "Start werk").click();
  await expect(button(forgetful, "Stop werk")).toBeVisible({ timeout: 15_000 });
  const clockOutAt = await nextMinuteInBrussels(forgetful);
  await forgetful.context().close();

  // 2. The manager opens the person on Vandaag and starts a correction.
  const manager = await newActorPage(browser);
  const managerErrors = collectConsoleErrors(manager);
  await enrolManagerTotp(manager);
  await manager
    .getByRole("button", { name: EMPLOYEE_NAME })
    .filter({ visible: true })
    .first()
    .click();
  await manager
    .getByRole("complementary", { name: "Details" })
    .getByRole("link", { name: "Correctie toevoegen" })
    .click();
  await expect(manager).toHaveURL(/\/correctie\?terug=vandaag$/);
  await expect(manager.getByRole("heading", { level: 1 })).toHaveText(
    `Correctie voor ${EMPLOYEE_NAME}`,
  );

  // Step 1 and 2: what is missing, on which day and at what time.
  await button(manager, "Een registratie ontbreekt").click();
  await button(manager, "Volgende").click();
  await manager.getByRole("button", { name: /^Vandaag, / }).click();
  await button(manager, "Gestopt met werken").click();
  await manager.getByLabel("Tijdstip").fill(clockOutAt);
  await button(manager, "Volgende").click();

  // Step 3: the reason is required and the employee reads it.
  await expect(manager.getByText("Stap 3 van 3")).toBeVisible();
  await expect(
    manager.getByText("Je medewerker ziet deze uitleg.", { exact: false }),
  ).toBeVisible();
  await expect(manager.getByText("Wordt", { exact: true })).toBeVisible();
  await expect(button(manager, "Correctie opslaan")).toBeDisabled();
  await manager.getByLabel(/^Reden/).fill(reason);
  await button(manager, "Correctie opslaan").click();

  // Saved at once, back on Vandaag with a notice.
  const saved = manager
    .getByRole("status")
    .filter({ hasText: "Correctie opgeslagen voor" });
  await expect(saved).toContainText(EMPLOYEE_NAME, { timeout: 20_000 });
  // The address keeps why it was opened; the notice itself is said once.
  await expect(manager).toHaveURL(/\/manage\?gecorrigeerd=[0-9a-f-]{36}$/);
  // The browser's back button does not open the finished form again, and coming
  // back does not say "opgeslagen" a second time.
  await manager.goBack();
  await expect(saved).toBeHidden();
  await expect(manager.getByRole("heading", { level: 1 })).toHaveText("Vandaag");
  await manager.goForward();
  await expect(manager.getByRole("heading", { level: 1 })).toHaveText("Vandaag");
  await expect(saved).toBeHidden();

  // 3. The employee's page shows the corrected shift, with an "Aanpassen" link.
  await manager.goto("/manage/team");
  await manager.getByRole("link", { name: EMPLOYEE_NAME }).click();
  await expect(manager).toHaveURL(
    /\/manage\/medewerker\/[0-9a-f-]{36}(\?van=[a-z]+)?$/,
  );
  await expect(manager.getByText("aangepast").first()).toBeVisible();
  await expect(
    manager.getByRole("link", { name: "Correctie toevoegen" }),
  ).toBeVisible();
  await expect(
    manager.getByRole("link", { name: /^Uren van .* aanpassen$/ }).first(),
  ).toBeVisible();

  // 3b. The export of this month lists the correction: who, when, why, what changed.
  await manager.goto("/manage/meer/exports");
  // Earlier runs left exports signed with another (per-run) key: the new row is the
  // one whose download link was not there before, never just "the first link".
  const csvLinks = manager.locator('a[href^="/manage/meer/exports/"][href$="/csv"]');
  const exportBases = () =>
    csvLinks.evaluateAll((links) =>
      links.map((link) => (link.getAttribute("href") ?? "").replace(/\/csv$/, "")),
    );
  // The history streams in after the form: wait for its rows (or its empty state,
  // which is there twice for a moment while it moves into place).
  await expect(
    csvLinks.or(manager.getByText("Er zijn nog geen exports.")).first(),
  ).toBeAttached();
  const earlier = new Set(await exportBases());
  await manager.getByRole("radio", { name: "Deze maand" }).click();
  await button(manager, "Export maken").click();
  await expect(manager.getByText("De export is klaar.")).toBeVisible({
    timeout: 20_000,
  });
  // The new export appears in the history without a manual reload.
  let created = "";
  await expect
    .poll(async () => {
      created = (await exportBases()).find((base) => !earlier.has(base)) ?? "";
      return created;
    })
    .toMatch(/^\/manage\/meer\/exports\/[0-9a-f-]{36}$/);
  // The list exists twice (cards below lg, a table from lg): check the one shown.
  await expect(
    manager
      .getByText(/Formaat cloxa\.export\.v2/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  const download = async (segment: string): Promise<string> => {
    const response = await manager.request.get(`${created}/${segment}`);
    expect(response.status()).toBe(200);
    return response.text();
  };
  // The main download is the Excel file; the check files sit behind a disclosure.
  await expect(
    manager.getByRole("link", { name: /^Download uren \(Excel\)/ }).first(),
  ).toBeVisible();
  await manager
    .locator("summary:visible", { hasText: "Bestanden voor een controle" })
    .first()
    .click();
  const json = JSON.parse(await download("json")) as {
    content: {
      format_version: string;
      corrections: { reason: string | null; origin: string; employee_name: string }[];
    };
    signature: { algorithm: string };
  };
  expect(json.content.format_version).toBe("cloxa.export.v2");
  expect(json.signature.algorithm).toBe("Ed25519");
  expect(json.content.corrections).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        reason,
        origin: "manager",
        employee_name: EMPLOYEE_NAME,
      }),
    ]),
  );
  const corrections = await download("correcties");
  expect(corrections).toContain(reason);
  expect(corrections).toContain("Leidinggevende");
  const manifest = JSON.parse(await download("controle")) as {
    manifest: { files: { role: string }[] };
    signature: { keyId: string };
  };
  expect(manifest.manifest.files.map((file) => file.role)).toEqual([
    "content_json",
    "entries_csv",
    "corrections_csv",
  ]);

  // 4. The employee, on their own device, sees who changed their hours and why.
  const employee = await newActorPage(browser);
  const employeeErrors = collectConsoleErrors(employee);
  await loginWithEmailCode(employee, EMPLOYEE);
  await expect(employee).toHaveURL(/\/app$/);
  const notice = employee.getByRole("region", { name: "Aanpassingen aan je uren" });
  await expect(notice).toContainText("heeft je uren aangepast");
  await expect(notice).toContainText(reason);
  // "Klopt niet" opens the question about this change; back leads to the clock again.
  await notice.getByRole("link", { name: "Klopt niet" }).click();
  await expect(employee).toHaveURL(/\/app\/vragen\/nieuw\?/);
  await expect(
    employee.getByText("Je vraag gaat over de aanpassing door je leidinggevende."),
  ).toBeVisible();
  await employee.goBack();
  await expect(employee).toHaveURL(/\/app$/);
  // Read is read, also after a reload. An older change may take its place.
  await button(employee, "Ik heb het gezien").click();
  await expect(notice.getByText(reason)).toHaveCount(0);
  await employee.reload();
  await expect(
    button(employee, "Start werk").or(button(employee, "Stop werk")),
  ).toBeVisible();
  await expect(employee.getByText(reason)).toHaveCount(0);
  await employee.goto("/app/vragen");
  const card = employee
    .getByRole("main")
    .getByRole("listitem")
    .filter({ hasText: "Aangepast door je leidinggevende" })
    .filter({ hasText: reason });
  await expect(card).toBeVisible();
  await card.getByRole("button").click();
  const detail = employee.getByRole("dialog");
  await expect(detail).toContainText(reason);
  // Information, not a pending question: nothing to withdraw.
  await expect(detail.getByRole("button", { name: "Intrekken" })).toHaveCount(0);

  expect(managerErrors).toEqual([]);
  expect(employeeErrors).toEqual([]);
});
