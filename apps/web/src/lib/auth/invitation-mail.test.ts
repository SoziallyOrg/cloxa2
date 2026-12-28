import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { INVITATION_REDIRECT } from "./invitation-mail";

const supabase = (path: string) =>
  readFileSync(new URL(`../../../../../supabase/${path}`, import.meta.url), "utf8");

/** The app, the mail template and the subject must name the same marker. */
describe("the invitation mail", () => {
  const condition = `{{ if eq .RedirectTo "${INVITATION_REDIRECT}" }}`;
  const [invitation = "", login = ""] = supabase("templates/magic_link.html")
    .split(condition)[1]!
    .split("{{ else }}");

  it("is its own text in the login mail template, with a way in after the button", () => {
    expect(invitation).toContain("Je bent uitgenodigd voor Cloxa");
    expect(invitation).toContain("type=email");
    expect(invitation).toContain("{{ .SiteURL }}/login");
    expect(login).toContain("{{ .Token }}");
    // Anyone with the publishable key can choose the redirect: it is compared, never shown.
    expect(invitation + login).not.toContain(".RedirectTo");
  });

  it("has its own subject, and Supabase accepts the marker", () => {
    const config = supabase("config.toml");
    expect(config).toContain(
      `subject = '${condition}Je bent uitgenodigd voor Cloxa{{ else }}Je inlogcode voor Cloxa{{ end }}'`,
    );
    expect(/^additional_redirect_urls = .*$/m.exec(config)?.[0]).toContain(
      `"${INVITATION_REDIRECT}"`,
    );
  });
});
