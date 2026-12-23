import { afterEach, describe, expect, it, vi } from "vitest";

import { refreshWhenReachable } from "./refresh";

function browser(onLine: boolean, answer: () => Promise<Response>) {
  vi.stubGlobal("navigator", { onLine });
  const fetchMock = vi.fn(answer);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe("refreshWhenReachable", () => {
  it("refreshes once the server has answered", async () => {
    browser(true, () => Promise.resolve(new Response("{}")));
    const refresh = vi.fn();
    expect(await refreshWhenReachable({ refresh })).toBe(true);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("leaves the page alone without a network, and asks nothing", async () => {
    const fetchMock = browser(false, () => Promise.resolve(new Response("{}")));
    const refresh = vi.fn();
    expect(await refreshWhenReachable({ refresh })).toBe(false);
    expect(refresh).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("leaves the page alone on Wi-Fi without internet or while the server restarts", async () => {
    const refresh = vi.fn();
    browser(true, () => Promise.reject(new TypeError("Failed to fetch")));
    expect(await refreshWhenReachable({ refresh })).toBe(false);
    browser(true, () => Promise.resolve(new Response("", { status: 502 })));
    expect(await refreshWhenReachable({ refresh })).toBe(false);
    expect(refresh).not.toHaveBeenCalled();
  });
});
