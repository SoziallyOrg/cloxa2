import { expect, test } from "@playwright/test";

import { pairTablet, revokeKiosk } from "./kiosk-support";
import {
  addStaff,
  button,
  createKioskAt,
  deactivateSite,
  enrolTotp,
  ensureSite,
  enterPinFor,
  newActorPage,
  offboard,
  openEmployee,
  OWNER,
  runTag,
  SITE_NORTH,
  teamRow,
} from "./onboarding-support";
import { collectConsoleErrors } from "./support";

/**
 * Staff without a login (ADR 012): the owner adds a person with a statute and a
 * kiosk PIN, adds a second person and leaves the PIN for later (the team list
 * then says "Nog geen pincode"), and the first person clocks in and out at a
 * kiosk with that PIN. Everything lives on a fixed e2e site that is activated
 * first and deactivated last; the people and the kiosk are made fresh per run.
 */
const PIN = "7391";

test("owner adds staff without a login; the PIN clocks them in at the kiosk", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const tag = runTag();
  const withPin = `Pim Zonderlogin ${tag}`;
  const withoutPin = `Lore Laterpin ${tag}`;
  const kioskName = `E2E tablet ${tag}`;

  const admin = await newActorPage(browser);
  const adminErrors = collectConsoleErrors(admin);
  await enrolTotp(admin, OWNER);
  await ensureSite(admin, SITE_NORTH);

  // 1. A student with a code and a PIN, straight away.
  await addStaff(admin, {
    name: withPin,
    code: `S-${tag}`,
    statute: "Student",
    siteNames: [SITE_NORTH],
    pin: PIN,
  });
  // 2. A bediende whose PIN is left for later.
  await addStaff(admin, { name: withoutPin, siteNames: [SITE_NORTH] });

  // The list names the missing PIN, and only for the person without one.
  await admin.goto("/manage/team");
  await expect(teamRow(admin, withoutPin)).toContainText("Nog geen pincode");
  await expect(teamRow(admin, withPin)).not.toContainText("Nog geen pincode");
  await expect(teamRow(admin, withPin)).toContainText("Student");
  await expect(teamRow(admin, withPin)).toContainText(SITE_NORTH);

  // The page of the person with a PIN: the statute from the form, and a PIN that is set.
  await openEmployee(admin, withPin);
  await expect(admin.getByRole("button", { name: /^Statuut wijzigen/ })).toContainText(
    "Student",
  );
  await expect(admin.getByRole("button", { name: /^Kiosk-pincode/ })).toContainText(
    "Ingesteld",
  );
  await openEmployee(admin, withoutPin);
  await expect(admin.getByRole("button", { name: /^Kiosk-pincode/ })).toContainText(
    "Nog niet ingesteld",
  );

  // 3. A kiosk for the site; the tablet is its own browser context.
  const code = await createKioskAt(admin, SITE_NORTH, kioskName);
  const tablet = await newActorPage(browser);
  const tabletErrors = collectConsoleErrors(tablet);
  await pairTablet(tablet, code);

  // The person with a PIN starts and stops work.
  await enterPinFor(tablet, withPin, PIN);
  await button(tablet, "Start werk").click();
  await expect(tablet.getByText(/^Gestart om \d{2}:\d{2}, /)).toBeVisible({
    timeout: 15_000,
  });
  await expect(tablet.getByRole("heading", { name: "Kies je naam" })).toBeVisible({
    timeout: 10_000,
  });
  await enterPinFor(tablet, withPin, PIN);
  await button(tablet, "Stop werk").click();
  await expect(tablet.getByText(/^Gestopt om \d{2}:\d{2}, /)).toBeVisible({
    timeout: 15_000,
  });
  await expect(tablet.getByRole("heading", { name: "Kies je naam" })).toBeVisible({
    timeout: 10_000,
  });

  // The person without a PIN is on the tiles, but is told to ask for one.
  await button(tablet, withoutPin).click();
  await expect(
    tablet.getByText(
      "Je hebt nog geen pincode. Vraag je leidinggevende om er een in te stellen.",
    ),
  ).toBeVisible();

  // Tidy up: revoke the kiosk (its page is still open), end both employments, close the site.
  await revokeKiosk(admin, kioskName);
  await offboard(admin, withPin);
  await offboard(admin, withoutPin);
  await deactivateSite(admin, SITE_NORTH);

  expect(adminErrors).toEqual([]);
  expect(tabletErrors).toEqual([]);
});
