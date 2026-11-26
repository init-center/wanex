import type { RuntimeAbortSignal } from "@wanex/protocol";
import { wellFormedText } from "../resources/text.js";
import { isPublicAddress, PublicQueryError, publicUrl } from "./http.js";

const endpoint = "https://api.tavily.com/search";
const responseLimit = 256 * 1024;
const resultLimit = 5;

export async function searchWeb(query: unknown, key: string, signal?: RuntimeAbortSignal) {
  if (typeof query !== "string" || !query.trim() || query.length > 400 || /[\u0000-\u001f\u007f]/u.test(query))
    throw new PublicQueryError("invalid_input");
  const controller = new AbortController();
  const stop = () => controller.abort(new PublicQueryError("cancelled"));
  signal?.addEventListener("abort", stop, { once: true });
  if (signal?.aborted) stop();
  const timer = setTimeout(() => controller.abort(new PublicQueryError("timeout")), 8000);
  try {
    controller.signal.throwIfAborted();
    const response = await fetch(endpoint, {
      method: "POST", redirect: "error", signal: controller.signal,
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        query: query.trim(), max_results: resultLimit, search_depth: "basic", auto_parameters: false,
        include_answer: false, include_raw_content: false, include_images: false,
      }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      const kind = response.status === 429 || response.status === 432 ? "rate_limited"
        : response.status === 401 || response.status === 403 ? "access_denied"
        : "http_error";
      throw new PublicQueryError(kind);
    }
    const body = response.body;
    if (!body) throw new PublicQueryError("invalid_response");
    const reader = body.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let text = "";
    let size = 0;
    try {
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        size += next.value.byteLength;
        if (size > responseLimit) throw new PublicQueryError("response_too_large");
        text += decoder.decode(next.value, { stream: true });
      }
      text += decoder.decode();
    } finally {
      await reader.cancel();
      reader.releaseLock();
    }
    let value: unknown;
    try { value = JSON.parse(text); } catch { throw new PublicQueryError("invalid_response"); }
    const results = record(value).results;
    if (!Array.isArray(results)) throw new PublicQueryError("invalid_response");
    const links = new Map<string, { source: string; title: string; snippet: string }>();
    for (const result of results) {
      const row = record(result);
      if (typeof row.url !== "string" || typeof row.title !== "string" ||
          typeof row.content !== "string") continue;
      let url: URL;
      try { url = publicUrl(row.url); } catch { continue; }
      const address = url.hostname.replace(/^\[|\]$/gu, "");
      if ((address.includes(":") || /^[\d.]+$/u.test(address)) && !isPublicAddress(address)) continue;
      if (url.protocol !== "https:" || links.has(url.href)) continue;
      links.set(url.href, {
        source: url.href,
        title: wellFormedText(row.title.trim().slice(0, 240)),
        snippet: wellFormedText(row.content.trim().slice(0, 800)),
      });
      if (links.size === resultLimit) break;
    }
    if (!links.size) throw new PublicQueryError("not_found");
    return { kind: "public_query.search", status: "found", provider: "tavily", results: [...links.values()] };
  } catch (error) {
    controller.signal.throwIfAborted();
    if (error instanceof PublicQueryError) throw error;
    throw new PublicQueryError("connection_failed");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function isSearchResultUrl(content: unknown, url: URL): boolean {
  const value = record(content);
  return value.kind === "public_query.search" && value.status === "found" && value.provider === "tavily" &&
    Array.isArray(value.results) && value.results.some(result => record(result).source === url.href);
}
