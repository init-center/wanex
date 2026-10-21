import type { Client } from "../../client/contracts.js";

const extensions: Readonly<Record<string, string>> = { "image/avif": "avif", "image/gif": "gif", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const maximumBytes = 25 * 1024 * 1024;

export async function readImageDownload(client: Client, request: {
  readonly resourceId: string; readonly sha256: string; readonly sessionId?: string;
}, signal: AbortSignal): Promise<{ readonly blob: Blob; readonly filename: string }> {
  if (client.prepareResourceDelivery === undefined) throw new Error("Resource delivery unavailable");
  const delivery = await client.prepareResourceDelivery({ ...request, purpose: "preview" });
  try {
    signal.throwIfAborted();
    const url = new URL(delivery.url, location.href);
    const extension = extensions[delivery.mediaType];
    if (url.origin !== location.origin || !["http:", "https:", "blob:"].includes(url.protocol) || url.username || url.password ||
      delivery.resourceId !== request.resourceId || delivery.sha256 !== request.sha256 || delivery.sessionId !== request.sessionId ||
      delivery.resourceKind !== "image" || delivery.purpose !== "preview" || extension === undefined ||
      !Number.isSafeInteger(delivery.sizeBytes) || delivery.sizeBytes <= 0 || delivery.sizeBytes > maximumBytes) throw new Error("Invalid image delivery");
    const response = await fetch(url, { credentials: "same-origin", redirect: "error", signal });
    if (!response.ok || response.body === null || response.headers.get("content-type")?.split(";")[0]?.trim() !== delivery.mediaType) throw new Error("Image download failed");
    const reader = response.body.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    try {
      for (;;) {
        signal.throwIfAborted();
        const next = await reader.read();
        if (next.done) break;
        size += next.value.byteLength;
        if (size > delivery.sizeBytes || size > maximumBytes) throw new Error("Image download exceeded evidence");
        chunks.push(new Uint8Array(next.value));
      }
    } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
    if (size !== delivery.sizeBytes) throw new Error("Image download size mismatch");
    const blob = new Blob(chunks, { type: delivery.mediaType });
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
    if (Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("") !== request.sha256) throw new Error("Image digest mismatch");
    signal.throwIfAborted();
    return { blob, filename: `image-${request.sha256.slice(0, 12)}.${extension}` };
  } finally { await client.releaseResourceDelivery?.(delivery).catch(() => undefined); }
}
