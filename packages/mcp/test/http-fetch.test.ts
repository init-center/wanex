import { expect, it } from "vite-plus/test";
import { boundedMcpFetch } from "../src/client/http-fetch.js";

it("bounds JSON responses and forces redirect rejection before SDK decoding", async () => {
  let redirect: string | undefined;
  const fetcher: typeof fetch = async (_input, init) => {
    redirect = init?.redirect;
    return new Response("x".repeat(2 * 1024 * 1024 + 1));
  };
  const response = await boundedMcpFetch(fetcher)("https://example.test/mcp", { redirect: "follow" });
  expect(redirect).toBe("error");
  await expect(response.text()).rejects.toThrow("MCP response exceeds 2 MiB");
});

it("streams a live SSE response immediately and resets the bound at event separators", async () => {
  let source!: ReadableStreamDefaultController<Uint8Array>;
  const encoder = new TextEncoder();
  const response = await boundedMcpFetch(async () => new Response(new ReadableStream<Uint8Array>({ start(controller) { source = controller; } }), { headers: { "content-type": "text/event-stream; charset=utf-8" } }))("https://example.test/mcp");
  const reader = response.body!.getReader();
  const chunk = encoder.encode("data: " + "x".repeat(1024 * 1024) + "\r\n\r\n");
  source.enqueue(chunk);
  expect((await reader.read()).value?.byteLength).toBe(chunk.byteLength);
  // More than 2 MiB over the lifetime of the open stream is valid.
  source.enqueue(chunk); expect((await reader.read()).value?.byteLength).toBe(chunk.byteLength);
  source.enqueue(chunk); expect((await reader.read()).value?.byteLength).toBe(chunk.byteLength);
  source.close(); expect((await reader.read()).done).toBe(true);
});

it("rejects an oversized SSE event across chunks and cancels its source", async () => {
  let source!: ReadableStreamDefaultController<Uint8Array>, cancelled = false;
  const response = await boundedMcpFetch(async () => new Response(new ReadableStream<Uint8Array>({ start(controller) { source = controller; }, cancel() { cancelled = true; } }), { headers: { "content-type": "text/event-stream" } }))("https://example.test/mcp");
  const reader = response.body!.getReader();
  source.enqueue(new Uint8Array(1024 * 1024)); await reader.read();
  source.enqueue(new Uint8Array(1024 * 1024 + 1));
  await expect(reader.read()).rejects.toThrow("MCP event exceeds 2 MiB");
  await expect.poll(() => cancelled).toBe(true);
});
