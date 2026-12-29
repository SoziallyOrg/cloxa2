import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `public/sw.js` in a fake worker: which clock screen is kept for a moment
 * without internet, and that nothing comes back after signing out.
 */

const ORIGIN = "https://cloxa.test";
const source = readFileSync(new URL("../../../public/sw.js", import.meta.url), "utf8");

interface FakeResponse {
  readonly body: string;
  readonly ok: boolean;
  readonly status: number;
  readonly redirected: boolean;
  readonly type: string;
  clone(): FakeResponse;
  text(): Promise<string>;
}

function answer(body: string, over: Partial<FakeResponse> = {}): FakeResponse {
  const response: FakeResponse = {
    body,
    ok: true,
    status: 200,
    redirected: false,
    type: "basic",
    clone: () => answer(body, over),
    text: async () => body,
    ...over,
  };
  return response;
}
/** The clock screen carries a mark that a failed page has not. */
const clock = (text: string) => answer(`<div data-clock-screen="">${text}</div>`);
const toLogin = () => answer("", { ok: false, type: "opaqueredirect" });

/** As in a browser: whoever holds a deleted cache writes to it, unseen. */
function fakeCaches() {
  const stores = new Map<string, Map<string, FakeResponse>>();
  const pathOf = (request: string | { url: string }) =>
    typeof request === "string" ? request : request.url.replace(ORIGIN, "");
  return {
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    open: async (name: string) => {
      const store = stores.get(name) ?? new Map<string, FakeResponse>();
      stores.set(name, store);
      return {
        match: async (request: string | { url: string }) => store.get(pathOf(request)),
        put: async (request: string | { url: string }, response: FakeResponse) => {
          store.set(pathOf(request), response);
        },
        delete: async (request: string | { url: string }) =>
          store.delete(pathOf(request)),
      };
    },
  };
}

type Listener = (event: Record<string, unknown>) => void;
type Fetch = (
  request: string | { url: string },
  options?: RequestInit,
) => Promise<FakeResponse>;

function startWorker() {
  const listeners = new Map<string, Listener>();
  const caches = fakeCaches();
  const fetch = vi.fn<Fetch>();
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, listener: Listener) =>
      listeners.set(type, listener),
    skipWaiting: () => undefined,
    clients: { claim: async () => undefined },
  };
  const Redirecting = {
    redirect: (path: string) => answer(`to ${path}`, { redirected: true }),
  };
  new Function("self", "caches", "fetch", "Response", source)(
    self,
    caches,
    fetch,
    Redirecting,
  );

  /** Opens a page through the worker; `settled` is everything it does after that. */
  function open(path: string) {
    const later: Promise<unknown>[] = [];
    let shown: Promise<FakeResponse> | undefined;
    listeners.get("fetch")!({
      request: { method: "GET", mode: "navigate", url: ORIGIN + path },
      respondWith: (response: Promise<FakeResponse>) => (shown = response),
      waitUntil: (work: Promise<unknown>) => later.push(work),
    });
    const settled = async () => {
      await shown?.catch(() => undefined);
      await Promise.all(later);
    };
    return { shown: shown!, settled };
  }

  /** What a page does when the clock changed; resolves with the worker's reply. */
  function renew(origin = ORIGIN): Promise<unknown> {
    return new Promise((resolve) => {
      let working = false;
      listeners.get("message")!({
        origin,
        data: "renew-shell",
        ports: [{ postMessage: resolve }],
        waitUntil: () => (working = true),
      });
      if (!working) resolve("ignored");
    });
  }

  const kept = async () =>
    (await (await caches.open("cloxa-shell-v1")).match("/app"))?.body;

  return { caches, fetch, open, renew, kept };
}

let worker: ReturnType<typeof startWorker>;
beforeEach(() => {
  worker = startWorker();
});

/** The clock screen was opened with a connection, before "Start werk". */
async function openedBeforeWork() {
  worker.fetch.mockResolvedValueOnce(clock("Start werk"));
  await worker.open("/app").settled();
  expect(await worker.kept()).toContain("Start werk");
}

describe("the kept clock screen", () => {
  it("opens without internet, also when another page was asked for", async () => {
    await openedBeforeWork();
    worker.fetch.mockRejectedValue(new TypeError("offline"));
    expect((await worker.open("/app").shown).body).toContain("Start werk");
    expect((await worker.open("/app/uren").shown).body).toBe("to /app");
  });

  it("is not replaced by a question on the same address", async () => {
    await openedBeforeWork();
    worker.fetch.mockResolvedValueOnce(clock("Waar werk je?"));
    await worker.open("/app?locatie=kiezen").settled();
    expect(await worker.kept()).toContain("Start werk");
  });

  it("follows the clock after a press", async () => {
    await openedBeforeWork();
    worker.fetch.mockResolvedValueOnce(clock("Stop werk"));
    expect(await worker.renew()).toBe(true);
    expect(await worker.kept()).toContain("Stop werk");
  });

  it("is brought up to date when another page is loaded", async () => {
    await openedBeforeWork();
    worker.fetch
      .mockResolvedValueOnce(answer("Mijn uren"))
      .mockResolvedValueOnce(clock("Stop werk"));
    await worker.open("/app/uren").settled();
    expect(await worker.kept()).toContain("Stop werk");
  });

  it("stays as it was when the connection goes", async () => {
    await openedBeforeWork();
    worker.fetch.mockRejectedValue(new TypeError("offline"));
    expect(await worker.renew()).toBe(false);
    expect(await worker.kept()).toContain("Start werk");
  });

  it("stays as it was when the server fails", async () => {
    await openedBeforeWork();
    for (const failed of [
      answer("", { ok: false }),
      // The loading screen, and then an error instead of the clock: still a 200.
      answer("<p>Er ging iets mis</p>"),
    ]) {
      worker.fetch.mockResolvedValueOnce(failed);
      expect(await worker.renew()).toBe(false);
      worker.fetch.mockResolvedValueOnce(failed);
      await worker.open("/app").settled();
      expect(await worker.kept()).toContain("Start werk");
    }
  });

  it("opens when the server answers with an error", async () => {
    await openedBeforeWork();
    worker.fetch.mockResolvedValue(answer("error page", { ok: false, status: 500 }));
    expect((await worker.open("/app").shown).body).toContain("Start werk");
    expect(await worker.kept()).toContain("Start werk");
    // Another page shows its own error, with a way to the clock on it.
    expect((await worker.open("/app/uren").shown).body).toBe("error page");
  });

  it("opens by name from an error page, without asking the server", async () => {
    await openedBeforeWork();
    expect((await worker.open("/app?klok=bewaard").shown).body).toContain("Start werk");
    expect(worker.fetch).toHaveBeenCalledTimes(1);
  });

  it("stays as it was when a file of the new version does not arrive", async () => {
    await openedBeforeWork();
    const page = `<script src="/_next/static/chunks/new.js"></script>Stop werk`;
    worker.fetch
      .mockResolvedValueOnce(clock(page))
      .mockRejectedValueOnce(new TypeError("offline"));
    expect(await worker.renew()).toBe(false);
    expect(await worker.kept()).toContain("Start werk");
  });

  it("brings the files the new version names, once", async () => {
    await openedBeforeWork();
    const page = String.raw`<script src="/_next/static/chunks/a.js"></script><script>push("I[1,[\"/_next/static/chunks/a.js\",\"/_next/static/chunks/b.js\"]]")</script>`;
    worker.fetch.mockImplementation(async (request) =>
      request === "/app" ? clock(page) : answer("file"),
    );
    await worker.renew();
    await worker.renew();
    const asked = worker.fetch.mock.calls.map(([request]) => request);
    expect(asked.filter((path) => path === "/_next/static/chunks/a.js")).toHaveLength(
      1,
    );
    expect(asked.filter((path) => path === "/_next/static/chunks/b.js")).toHaveLength(
      1,
    );
    expect(await worker.kept()).toContain(page);
  });

  it("asks for no other page that a text on the screen names, and never as the person", async () => {
    await openedBeforeWork();
    const reason =
      "/_next/static/../../mijn-gegevens /_next/static/%2e%2e/%2e%2e/app/uren/export";
    const page = `<script src="/_next/static/chunks/a.js"></script><p>${reason}</p>`;
    worker.fetch.mockImplementation(async (request) =>
      request === "/app" ? clock(page) : answer("file"),
    );
    expect(await worker.renew()).toBe(true);
    const files = worker.fetch.mock.calls.filter(([request]) => request !== "/app");
    expect(files.slice(1)).toEqual([
      ["/_next/static/chunks/a.js", { credentials: "omit" }],
    ]);
  });

  it("never lets an older answer replace a newer one", async () => {
    await openedBeforeWork();
    let answerLate: (response: FakeResponse) => void = () => undefined;
    worker.fetch
      .mockReturnValueOnce(new Promise((resolve) => (answerLate = resolve)))
      .mockResolvedValueOnce(clock("Stop werk"));
    const slow = worker.renew();
    await worker.renew();
    answerLate(clock("Start werk"));
    await slow;
    expect(await worker.kept()).toContain("Stop werk");
  });

  it("ignores a message from another origin", async () => {
    await openedBeforeWork();
    expect(await worker.renew("https://elsewhere.test")).toBe("ignored");
    expect(worker.fetch).toHaveBeenCalledTimes(1);
  });
});

describe("after signing out", () => {
  it("has no screen to open by name", async () => {
    await openedBeforeWork();
    await worker.caches.delete("cloxa-shell-v1");
    worker.fetch.mockResolvedValue(toLogin());
    expect((await worker.open("/app?klok=bewaard").shown).type).toBe("opaqueredirect");
  });

  it("makes no new copy", async () => {
    await openedBeforeWork();
    await worker.caches.delete("cloxa-shell-v1");
    expect(await worker.renew()).toBe(true);
    expect(worker.fetch).toHaveBeenCalledTimes(1);
    expect(await worker.kept()).toBeUndefined();
  });

  it("an answer that was on its way does not bring the screen back", async () => {
    await openedBeforeWork();
    let answerLate: (response: FakeResponse) => void = () => undefined;
    worker.fetch.mockReturnValueOnce(new Promise((resolve) => (answerLate = resolve)));
    const slow = worker.renew();
    await vi.waitFor(() => expect(worker.fetch).toHaveBeenCalledTimes(2));
    await worker.caches.delete("cloxa-shell-v1");
    answerLate(clock("Stop werk"));
    await slow;
    expect(await worker.kept()).toBeUndefined();
  });

  it("forgets the screen when the server sends the person to the login", async () => {
    await openedBeforeWork();
    worker.fetch.mockResolvedValueOnce(toLogin());
    await worker.open("/app").settled();
    expect(await worker.kept()).toBeUndefined();
  });

  it("forgets it too when another page finds that out", async () => {
    await openedBeforeWork();
    worker.fetch.mockResolvedValue(toLogin());
    await worker.open("/app/uren").settled();
    expect(await worker.kept()).toBeUndefined();
  });
});
