import { createHmac } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { hqEventsUrlSchema, readHqConfig } from "./config";
import { createRateLimiter, reportOpsFailure, sendEvent, signBody } from "./report";
import {
  buildOpsReportData,
  buildReportData,
  scrubDigest,
  scrubEnvironment,
  scrubErrorName,
  scrubMessage,
  scrubMethod,
  scrubOpsCode,
  scrubRelease,
  scrubRoute,
} from "./scrub";

const SECRET = "s".repeat(40);
const URL_OK = "https://hq.example.test/api/events/cloxa";
const META = { release: "r1", environments: ["production"] };
const data = buildReportData(
  { error: new Error("boom happened"), routePath: "/manage/x", method: "GET" },
  META,
);

/** Sends one event through a mocked fetch and returns what HQ would receive. */
async function capture(
  event: "server_error" | "job_failed",
  input: Parameters<typeof buildReportData>[0],
  meta: Parameters<typeof buildReportData>[1] = META,
) {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 202 });
  await sendEvent(event, buildReportData(input, meta), {
    config: { url: URL_OK, secret: SECRET },
    fetch: fetchMock,
    now: () => 1_700_000_000_000,
  });
  const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return {
    headers: init.headers as Record<string, string>,
    body: init.body as string,
    parsed: JSON.parse(init.body as string) as Record<string, unknown>,
  };
}

describe("scrubMessage", () => {
  it.each([
    ["mail a.b@example.com failed", "a.b@example.com"],
    ["row 3f2b8c1e-1d2a-4b3c-8d4e-5f6a7b8c9d0e missing", "3f2b8c1e"],
    ["bad number 0471234567 given", "0471234567"],
    ["token eyJhbGciOi.eyJzdWIiOiIx.abcDEF123 rejected", "eyJ"],
    ["key sb_secret_abcdefghijkl used", "abcdefghijkl"],
    ["blob AAAAAAAAAAAAAAAAAAAAAAAAAAAA seen", "AAAAAAAA"],
    ["connect to 192.168.1.20 failed", "192.168"],
    ["connect to fe80:0:0:0:1:2:3:4 failed", "fe80"],
    ["bad request /x?token=secret", "secret"],
  ])("removes sensitive parts of %s", (input, leak) => {
    const out = scrubMessage(input);
    expect(out).not.toContain(leak);
  });

  it("truncates to 300 chars and drops empty results", () => {
    expect(scrubMessage("word ".repeat(200)).length).toBeLessThanOrEqual(300);
    expect(scrubMessage("0471234567 a@b.co")).toBe("");
    expect(scrubMessage(undefined)).toBe("");
  });

  it("strips control characters without fusing words", () => {
    expect(scrubMessage("first\nsecond\u0000third\u007fend")).toBe(
      "first second third end",
    );
    expect(scrubMessage("ok\u0085message")).toBe("ok message");
  });
});

describe("field rules", () => {
  it("route keeps only templates and omits anything else", () => {
    expect(scrubRoute("/manage/medewerker/[id]")).toBe("/manage/medewerker/[id]");
    expect(scrubRoute("/manage/x?email=a@b.c")).toBe("/manage/x");
    expect(scrubRoute("/a#frag")).toBe("/a");
    expect(scrubRoute("https://evil/x")).toBe("");
    expect(scrubRoute(`/${"a".repeat(200)}`)).toBe("");
    expect(scrubRoute(undefined)).toBe("");
  });

  it("method is one of the HQ list or omitted", () => {
    expect(scrubMethod("post")).toBe("POST");
    expect(scrubMethod("TRACE")).toBe("");
    expect(scrubMethod(42)).toBe("");
  });

  it("digest is restricted to its charset and length", () => {
    expect(scrubDigest("1234567890:ab_c.d-e")).toBe("1234567890:ab_c.d-e");
    expect(scrubDigest("bad digest!")).toBe("");
    expect(scrubDigest("a".repeat(65))).toBe("");
  });

  it("errorName falls back to Error and is capped at 80", () => {
    expect(scrubErrorName("TypeError")).toBe("TypeError");
    expect(scrubErrorName("a".repeat(81))).toBe("Error");
    expect(scrubErrorName("a".repeat(80))).toBe("a".repeat(80));
    expect(scrubErrorName("bad name")).toBe("Error");
  });

  it("release is restricted to its charset and length or omitted", () => {
    expect(scrubRelease("1.2.3+build_4-x")).toBe("1.2.3+build_4-x");
    expect(scrubRelease("a".repeat(41))).toBe("");
    expect(scrubRelease("v 1")).toBe("");
  });

  it("environment maps to production, staging or development, else omitted", () => {
    expect(scrubEnvironment(["staging"])).toBe("staging");
    expect(scrubEnvironment(["Production "])).toBe("production");
    expect(scrubEnvironment([undefined, "development"])).toBe("development");
    expect(scrubEnvironment(["production", "staging"])).toBe("production");
    expect(scrubEnvironment(["test"])).toBe("");
    expect(scrubEnvironment([undefined])).toBe("");
  });

  it("omits empty fields instead of sending null or empty strings", () => {
    const bare = buildReportData(
      { error: { message: "0471234567" }, routePath: "https://x", method: "TRACE" },
      { release: "bad release", environments: ["test"] },
    );
    expect(bare).toEqual({ errorName: "Error" });
    expect(Object.values(data).every((v) => typeof v === "string" && v !== "")).toBe(
      true,
    );
  });
});

describe("report data", () => {
  it("contains only the allowed fields", () => {
    expect(Object.keys(data).sort()).toEqual(
      ["environment", "errorName", "method", "release", "route"].sort(),
    );
  });
});

describe("config", () => {
  it("accepts https, and http only on private hosts", () => {
    for (const ok of [
      "https://hq.example.com/api/events/cloxa",
      "http://localhost:3000/a",
      "http://100.64.1.2/a",
      "http://172.17.0.1:3000/a",
      "http://host.docker.internal:3000/a",
    ])
      expect(hqEventsUrlSchema.safeParse(ok).success).toBe(true);
    expect(hqEventsUrlSchema.safeParse("http://example.com/a").success).toBe(false);
    expect(hqEventsUrlSchema.safeParse("http://172.40.0.1/a").success).toBe(false);
  });

  it("is off unless both are valid", () => {
    expect(readHqConfig({})).toBeNull();
    expect(readHqConfig({ HQ_EVENTS_URL: URL_OK })).toBeNull();
    expect(
      readHqConfig({ HQ_EVENTS_URL: URL_OK, HQ_EVENTS_SECRET: "short" }),
    ).toBeNull();
    expect(readHqConfig({ HQ_EVENTS_URL: URL_OK, HQ_EVENTS_SECRET: SECRET })).toEqual({
      url: URL_OK,
      secret: SECRET,
    });
  });
});

describe("signing", () => {
  it("matches HMAC-SHA256 over timestamp.body", () => {
    const want = createHmac("sha256", SECRET)
      .update('1700000000.{"a":1}')
      .digest("hex");
    expect(signBody(SECRET, "1700000000", '{"a":1}')).toBe(`sha256=${want}`);
  });
});

describe("rate limit", () => {
  it("allows N per minute, then refills", () => {
    let t = 0;
    const limiter = createRateLimiter(3, () => t);
    expect([limiter.take(), limiter.take(), limiter.take(), limiter.take()]).toEqual([
      true,
      true,
      true,
      false,
    ]);
    t = 20_000;
    expect(limiter.take()).toBe(true);
    expect(limiter.take()).toBe(false);
  });
});

describe("sendEvent", () => {
  it("does nothing when unconfigured", async () => {
    const fetchMock = vi.fn();
    await sendEvent("server_error", data, { config: null, fetch: fetchMock });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends only the two signature headers besides content type", async () => {
    const { headers } = await capture("server_error", {
      error: new Error("x"),
    });
    expect(Object.keys(headers).sort()).toEqual(
      ["content-type", "x-signature", "x-timestamp"].sort(),
    );
    expect(headers["content-type"]).toBe("application/json");
  });

  it("signs timestamp.exact-raw-body", async () => {
    const { headers, body } = await capture("job_failed", { error: new Error("x") });
    expect(headers["x-timestamp"]).toBe("1700000000");
    expect(headers["x-signature"]).toBe(signBody(SECRET, "1700000000", body));
    expect(headers["x-signature"]).toMatch(/^sha256=[0-9a-f]{64}$/);
  });

  it("body conforms to HQ's strict top-level schema", async () => {
    const { parsed, body } = await capture("job_failed", {
      error: Object.assign(new Error("boom"), { digest: "dg-1" }),
      routePath: "/job/nightly",
      method: "POST",
    });
    expect(Object.keys(parsed).sort()).toEqual(["data", "event", "id", "occurredAt"]);
    expect(parsed["id"]).toMatch(/^[A-Za-z0-9_-]{8,80}$/);
    expect(parsed["event"]).toBe("job_failed");
    expect(new Date(parsed["occurredAt"] as string).toISOString()).toBe(
      parsed["occurredAt"],
    );
    expect(parsed["data"]).toEqual({
      route: "/job/nightly",
      method: "POST",
      digest: "dg-1",
      errorName: "Error",
      release: "r1",
      environment: "production",
    });
    expect(Buffer.byteLength(body)).toBeLessThanOrEqual(16 * 1024);
  });

  it("drops events over the limit", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 202 });
    const limiter = createRateLimiter(1, () => 0);
    const deps = { config: { url: URL_OK, secret: SECRET }, fetch: fetchMock, limiter };
    await sendEvent("server_error", data, deps);
    await sendEvent("server_error", data, deps);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("treats 202 as success without a warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await sendEvent("server_error", data, {
      config: { url: URL_OK, secret: SECRET },
      fetch: vi.fn().mockResolvedValue({ ok: true, status: 202 }),
    });
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("warns once with the status code only on 4xx and 5xx", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await sendEvent("server_error", data, {
      config: { url: URL_OK, secret: SECRET },
      fetch: vi.fn().mockResolvedValue({ ok: false, status: 400 }),
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]).toEqual(["HQ event not accepted (status 400)"]);
    warn.mockRestore();
  });

  it("never throws on network failure and logs no payload", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn().mockRejectedValue(new Error("ECONNREFUSED secret-host"));
    await expect(
      sendEvent("server_error", data, {
        config: { url: URL_OK, secret: SECRET },
        fetch: fetchMock,
      }),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0])).not.toContain("secret-host");
    warn.mockRestore();
  });
});

describe("ops failures", () => {
  const EMAIL = "jan.peeters@example.be";
  const UUID = "3f2b8c1e-1d2a-4b3c-8d4e-5f6a7b8c9d0e";
  const IP = "203.0.113.7";
  const IP6 = "2001:db8::1";

  it("keeps plain error codes and replaces anything else with unknown", () => {
    expect(scrubOpsCode("over_email_send_rate_limit")).toBe(
      "over_email_send_rate_limit",
    );
    expect(scrubOpsCode("EAUTH")).toBe("EAUTH");
    expect(scrubOpsCode(429)).toBe("429");
    expect(scrubOpsCode("http_503")).toBe("http_503");
    for (const leak of [
      EMAIL,
      UUID,
      IP,
      IP6,
      "0471234567",
      "a b",
      "",
      "x".repeat(65),
    ]) {
      expect(scrubOpsCode(leak)).toBe("unknown");
    }
    expect(scrubOpsCode(undefined)).toBe("unknown");
    expect(scrubOpsCode({ code: "x" })).toBe("unknown");
  });

  it("builds only route, errorName, release and environment", () => {
    expect(
      buildOpsReportData("invite_delivery", "over_email_send_rate_limit", META),
    ).toEqual({
      route: "/ops/invite_delivery",
      errorName: "over_email_send_rate_limit",
      release: "r1",
      environment: "production",
    });
  });

  it("sends a job_failed event with no email, uuid or IP in the body", async () => {
    for (const code of [EMAIL, UUID, IP, IP6, `user ${EMAIL} at ${IP}`]) {
      const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 202 });
      await reportOpsFailure("otp_request", code, {
        config: { url: URL_OK, secret: SECRET },
        fetch: fetchMock,
        limiter: createRateLimiter(10),
      });
      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const body = init.body as string;
      const parsed = JSON.parse(body) as {
        event: string;
        data: Record<string, string>;
      };
      expect(parsed.event).toBe("job_failed");
      expect(
        Object.keys(parsed.data).every((key) =>
          ["route", "errorName", "release", "environment"].includes(key),
        ),
      ).toBe(true);
      expect(parsed.data["route"]).toBe("/ops/otp_request");
      expect(parsed.data["errorName"]).toBe("unknown");
      expect(body).not.toContain("example.be");
      expect(body).not.toContain("3f2b8c1e");
      expect(body).not.toContain("203.0.113");
      expect(body).not.toContain("2001:db8");
    }
  });

  it("has its own bucket of 10 per minute", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 202 });
    const deps = { config: { url: URL_OK, secret: SECRET }, fetch: fetchMock };
    for (let i = 0; i < 12; i += 1) await reportOpsFailure("pilot_mail", "EAUTH", deps);
    expect(fetchMock).toHaveBeenCalledTimes(10);
    // Server errors still have room in theirs.
    await sendEvent("server_error", data, deps);
    expect(fetchMock).toHaveBeenCalledTimes(11);
  });
});
