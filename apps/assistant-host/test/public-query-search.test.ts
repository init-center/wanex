import { afterEach, expect, it, vi } from "vite-plus/test";
import { searchWeb } from "../src/public-query/search.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("limits the metered request, deduplicates links and rejects private literals", async () => {
  const entry = { url: "https://example.com/result", title: "Article", content: "Snippet" };
  const fetch = vi.fn(async () => Response.json({
    results: [entry, entry, { ...entry, url: "https://127.0.0.1/" }, { ...entry, url: "https://user@example.com/" }],
  }));
  vi.stubGlobal("fetch", fetch);
  await expect(searchWeb("example article", "fixture-key")).resolves.toMatchObject({
    status: "found", results: [{ source: entry.url, title: entry.title, snippet: entry.content }],
  });
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledWith("https://api.tavily.com/search", expect.objectContaining({
    redirect: "error",
    headers: expect.objectContaining({ authorization: "Bearer fixture-key" }),
    body: expect.stringContaining('"max_results":5'),
  }));
});

it.each([
  [432, "rate_limited"],
  [429, "rate_limited"],
  [401, "access_denied"],
] as const)("reports HTTP %s without retrying or leaking a response body", async (http, code) => {
  const fetch = vi.fn(async () => new Response("fixture-upstream-secret", { status: http }));
  vi.stubGlobal("fetch", fetch);
  await expect(searchWeb("query", "fixture-key")).rejects.toMatchObject({ code, message: code });
  expect(fetch).toHaveBeenCalledOnce();
});

it("ends an unresponsive search with one request", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn((_url: string, options: RequestInit) => new Promise<Response>((_, reject) => {
    options.signal?.addEventListener("abort", () => reject(options.signal?.reason), { once: true });
  }));
  vi.stubGlobal("fetch", fetch);
  const result = expect(searchWeb("query", "fixture-key")).rejects.toMatchObject({ code: "timeout" });
  await vi.advanceTimersByTimeAsync(8000);
  await result;
  expect(fetch).toHaveBeenCalledOnce();
});
