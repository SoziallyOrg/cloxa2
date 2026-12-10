import { describe, expect, it } from "vitest";
import { notFound, redirect } from "next/navigation";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";

import { actionErrorKey, callAction } from "./call";

const FALLBACK = "manageTeam.errorGeneric" as const;

describe("callAction", () => {
  it("returns the action's value when it resolves", async () => {
    await expect(callAction(async () => ({ ok: true }), FALLBACK)).resolves.toEqual({
      ok: true,
      value: { ok: true },
    });
  });

  it("rethrows a redirect so the router can follow it", async () => {
    const call = callAction(async () => redirect("/manage/vragen"), FALLBACK);
    await expect(call).rejects.toMatchObject({
      digest: expect.stringContaining("NEXT_REDIRECT"),
    });
  });

  it("rethrows notFound", async () => {
    const call = callAction(async () => notFound(), FALLBACK);
    await expect(call).rejects.toMatchObject({
      digest: expect.stringContaining("NEXT_HTTP_ERROR_FALLBACK"),
    });
  });

  it("maps an unknown action after a deploy to the app-updated message", async () => {
    const result = await callAction(async () => {
      throw new UnrecognizedActionError('Server Action "abc" was not found');
    }, FALLBACK);
    expect(result).toEqual({ ok: false, errorKey: "errors.appUpdated" });
  });

  it("maps a fetch failure to the no-connection message", async () => {
    const result = await callAction(async () => {
      throw new TypeError("Failed to fetch");
    }, FALLBACK);
    expect(result).toEqual({ ok: false, errorKey: "errors.noConnection" });
  });

  it("maps any other error to the caller's fallback, never the raw text", async () => {
    const result = await callAction(async () => {
      throw new Error("An unexpected response was received from the server.");
    }, FALLBACK);
    expect(result).toEqual({ ok: false, errorKey: FALLBACK });
    expect(JSON.stringify(result)).not.toContain("unexpected response");
  });

  it("maps a thrown non-error value to the fallback", async () => {
    const result = await callAction(async () => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      throw "boom";
    }, FALLBACK);
    expect(result).toEqual({ ok: false, errorKey: FALLBACK });
  });
});

describe("actionErrorKey", () => {
  it("recognises a TypeError by name across realms", () => {
    expect(actionErrorKey({ name: "TypeError", message: "" }, FALLBACK)).toBe(
      "errors.noConnection",
    );
  });

  it("falls back for null", () => {
    expect(actionErrorKey(null, FALLBACK)).toBe(FALLBACK);
  });
});
