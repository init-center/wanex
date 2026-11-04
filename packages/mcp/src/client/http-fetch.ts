/** Limit each protocol response/event before SDK JSON decoding; retain live SSE streaming. */
export function boundedMcpFetch(fetchImpl: typeof globalThis.fetch = globalThis.fetch): typeof globalThis.fetch {
  return async (input, init) => {
    const response = await fetchImpl(input, { ...init, redirect: "error" });
    if (!response.body) return response;
    const events = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() === "text/event-stream";
    let bytes = 0, lineBytes = 0;
    const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        if (events) {
          for (const byte of chunk) {
            if (++bytes > 2 * 1024 * 1024) throw new Error("MCP event exceeds 2 MiB");
            if (byte === 10) { if (lineBytes === 0) bytes = 0; lineBytes = 0; }
            else if (byte !== 13) lineBytes++;
          }
        } else if ((bytes += chunk.byteLength) > 2 * 1024 * 1024) throw new Error("MCP response exceeds 2 MiB");
        controller.enqueue(chunk);
      },
    }));
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  };
}
