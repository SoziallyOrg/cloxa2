import { expect, type Browser, type Page } from "@playwright/test";

import { loginWithEmailCode, resetFactors, totp } from "./support";

/**
 * Shared steps for the onboarding specs (staff without a login, employee edit,
 * locations, invitations). Everything a spec creates carries a per-run tag, so
 * reruns never collide; leftovers are cleaned by `supabase db reset`, not here.
 *
 * Accounts: `owner-e2e@demo.test` (owner of "Bakkerij Demo (fictief)") and
 * `modules-owner-e2e@demo.test` (owner of "Modules Test (fictief)") are the
 * dedicated e2e owners; the human demo accounts are never used.
 */
export const OWNER = "owner-e2e@demo.test";
export const MODULES_OWNER = "modules-owner-e2e@demo.test";
export const BAKERY_ORG = "Bakkerij Demo (fictief)";
export const MODULES_ORG = "Modules Test (fictief)";
/** Site 1 of the demo organization (it carries the organization's name). */
export const BAKERY_SITE = "Bakkerij Demo (fictief)";
/** Fixed, reused sites: a run activates them first and deactivates them last. */
export const SITE_NORTH = "E2E Onboarding Noord (fictief)";
export const SITE_SOUTH = "E2E Onboarding Zuid (fictief)";

export const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

/** Short, unique per call: names, codes and e-mail addresses of one run. */
export function runTag(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 36 ** 2).toString(36)}`;
}

export async function newActorPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  return context.newPage();
}

/** Resets the dedicated account's factors, logs in with an e-mail code and enrols a TOTP app. */
export async function enrolTotp(page: Page, address: string): Promise<void> {
  await resetFactors(address);
  await loginWithEmailCode(page, address);
  await expect(page).toHaveURL(/\/manage\/beveiliging\/instellen$/, {
    timeout: 20_000,
  });
  await button(page, "Start met instellen").click();
  await expect(page.getByRole("img", { name: /QR-code/ })).toBeVisible();
  const secret = (await page.getByTestId("totp-secret").innerText()).replace(/\s/g, "");
  await page.getByLabel("Code uit je app").fill(totp(secret));
  await button(page, "Bevestig en ga verder").click();
  await expect(page).toHaveURL(/\/manage$/, { timeout: 15_000 });
}

// Locations ----------------------------------------------------------------------------------

async function openLocations(page: Page): Promise<void> {
  await page.goto("/manage/meer/locaties");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Locaties");
}

/** "Nieuwe locatie" from the locations page; the new row shows up in the list. */
export async function createSite(page: Page, name: string): Promise<void> {
  await openLocations(page);
  await button(page, "Nieuwe locatie").click();
  const dialog = page.getByRole("dialog", { name: "Nieuwe locatie" });
  await dialog.getByLabel("Naam van de locatie").fill(name);
  await dialog.getByRole("button", { name: "Locatie toevoegen", exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await expect(page.getByRole("button", { name })).toBeVisible();
}

/** The site exists and is active: created, or activated again after an earlier run. */
export async function ensureSite(page: Page, name: string): Promise<void> {
  await openLocations(page);
  const row = page.getByRole("button", { name });
  if ((await row.count()) === 0) {
    await createSite(page, name);
    return;
  }
  if ((await row.filter({ hasText: "Niet actief" }).count()) === 0) return;
  await row.click();
  const dialog = page.getByRole("dialog", { name: "Locatie wijzigen" });
  await dialog.getByRole("button", { name: "Opnieuw activeren", exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await expect(row.filter({ hasText: "Niet actief" })).toHaveCount(0);
}

/** "Zet op niet actief", confirmed in the alert. */
export async function deactivateSite(page: Page, name: string): Promise<void> {
  await openLocations(page);
  await page.getByRole("button", { name }).click();
  const dialog = page.getByRole("dialog", { name: "Locatie wijzigen" });
  await dialog.getByRole("button", { name: "Zet op niet actief", exact: true }).click();
  await page
    .getByRole("alertdialog", { name: `${name} op niet actief zetten?` })
    .getByRole("button", { name: "Ja, zet op niet actief", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name }).filter({ hasText: "Niet actief" }),
  ).toBeVisible({ timeout: 15_000 });
}

// Staff without a login ---------------------------------------------------------------------

export interface NewStaff {
  name: string;
  code?: string;
  /** The label in the statute list, e.g. "Student". Default: Bediende. */
  statute?: string;
  siteNames: readonly string[];
  /** A PIN to set straight away; without one, "Pincode later instellen" is used. */
  pin?: string;
}

/** "Medewerker zonder e-mail toevoegen" on the team page, with or without the PIN step. */
export async function addStaff(page: Page, staff: NewStaff): Promise<void> {
  await page.goto("/manage/team");
  await button(page, "Medewerker zonder e-mail toevoegen").click();
  const form = page.getByRole("dialog", { name: "Medewerker zonder e-mail" });
  await form.getByLabel("Naam", { exact: true }).fill(staff.name);
  if (staff.code) await form.getByLabel(/^Code/).fill(staff.code);
  if (staff.statute) {
    await form.getByLabel("Statuut", { exact: true }).selectOption({
      label: staff.statute,
    });
  }
  for (const siteName of staff.siteNames) {
    await form.getByRole("checkbox", { name: siteName }).check();
  }
  await form.getByRole("button", { name: "Toevoegen en pincode kiezen" }).click();

  // Step 2 is the kiosk PIN: without it this person cannot clock in anywhere.
  const pinStep = page.getByRole("dialog", { name: `Pincode voor ${staff.name}` });
  await expect(pinStep).toBeVisible({ timeout: 15_000 });
  if (staff.pin) {
    await pinStep.getByLabel("Nieuwe pincode").fill(staff.pin);
    await pinStep.getByLabel("Herhaal de pincode").fill(staff.pin);
    await pinStep.getByRole("button", { name: "Kiosk-pincode instellen" }).click();
    await expect(pinStep.getByText("De pincode is ingesteld.")).toBeVisible({
      timeout: 15_000,
    });
    // The sheet's own close button and the "Klaar" below the form say the same.
    await pinStep.getByRole("button", { name: "Klaar", exact: true }).first().click();
  } else {
    await pinStep.getByRole("button", { name: "Pincode later instellen" }).click();
  }
  await expect(pinStep).toBeHidden();
}

/** The row of a person in the team table (desktop). */
export function teamRow(page: Page, text: string) {
  return page.getByRole("row").filter({ hasText: text });
}

/** From the team list to one person's page. */
export async function openEmployee(page: Page, name: string): Promise<void> {
  await page.goto("/manage/team");
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page).toHaveURL(/\/manage\/medewerker\/[0-9a-f-]{36}(\?van=[a-z]+)?$/);
}

/** "Uit dienst" for a person made by a spec, so the team list stays tidy. */
export async function offboard(page: Page, name: string): Promise<void> {
  await openEmployee(page, name);
  await button(page, "Uit dienst").click();
  await button(page, "Ja, zet uit dienst").click();
  await expect(page.getByText(/^Uit dienst sinds /)).toBeVisible({ timeout: 15_000 });
}

// Kiosk -------------------------------------------------------------------------------------

/** Creates a kiosk for the site (from Meer, Kiosks) and returns its pairing code. */
export async function createKioskAt(
  page: Page,
  siteName: string,
  kioskName: string,
): Promise<string> {
  await page.goto("/manage/meer");
  // The desktop sidebar has a Kiosks item too: take the one in the page.
  await page
    .getByRole("main")
    .getByRole("link", { name: "Kiosks", exact: true })
    .click();
  await expect(page).toHaveURL(/\/manage\/meer\/kiosks$/);
  await button(page, "Nieuwe kiosk").click();
  // The list behind the panel has a "Locatie" filter too.
  const panel = page.getByRole("dialog", { name: "Nieuwe kiosk" });
  await panel.getByLabel("Locatie").selectOption({ label: siteName });
  await panel.getByLabel("Naam van de tablet").fill(kioskName);
  await button(page, "Kiosk aanmaken").click();
  const codeText = page.getByTestId("pairing-code");
  await expect(codeText).toHaveText(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/, {
    timeout: 15_000,
  });
  return codeText.innerText();
}

/** Taps a name tile on the tablet and types a PIN on the pad. */
export async function enterPinFor(
  tablet: Page,
  name: string,
  pin: string,
): Promise<void> {
  await expect(tablet.getByRole("heading", { name: "Kies je naam" })).toBeVisible();
  await button(tablet, name).click();
  await expect(
    tablet.getByRole("heading", { name: "Voer je pincode in" }),
  ).toBeVisible();
  for (const digit of pin) await button(tablet, digit).click();
  await button(tablet, "OK").click();
}
