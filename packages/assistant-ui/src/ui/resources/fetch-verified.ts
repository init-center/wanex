import type { Client, PreparedResourceDelivery } from "../../client/contracts.js";

export interface VerifiedResourceRequest {
  readonly client: Client;
  readonly resourceId: string;
  readonly sha256: string;
  readonly sizeBytes?: number;
  readonly maxBytes: number;
  readonly resourceKind: string;
  readonly mediaType?: string | undefined;
  readonly sessionId?: string | undefined;
  readonly signal: AbortSignal;
  readonly requireSameOrigin?: boolean;
  readonly requireContentType?: boolean;
  readonly allowedMediaTypes?: Readonly<Record<string, string>>;
}

export async function fetchVerifiedResourceBytes(
  request: VerifiedResourceRequest,
): Promise<{
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly delivery: PreparedResourceDelivery;
}> {
  if (!request.client.prepareResourceDelivery) {
    throw new Error("Resource delivery unavailable");
  }
  if (
    request.sizeBytes !== undefined &&
    (!Number.isSafeInteger(request.sizeBytes) ||
      request.sizeBytes <= 0 ||
      request.sizeBytes > request.maxBytes)
  ) {
    throw new Error("Resource size out of bounds");
  }
  const delivery = await request.client.prepareResourceDelivery({
    resourceId: request.resourceId,
    sha256: request.sha256,
    purpose: "preview",
    ...(request.sessionId === undefined ? {} : { sessionId: request.sessionId }),
  });
  try {
    request.signal.throwIfAborted();
    if (
      delivery.resourceId !== request.resourceId ||
      delivery.sha256 !== request.sha256 ||
      delivery.sessionId !== request.sessionId ||
      delivery.purpose !== "preview" ||
      delivery.resourceKind !== request.resourceKind ||
      !Number.isSafeInteger(delivery.sizeBytes) ||
      delivery.sizeBytes <= 0 ||
      delivery.sizeBytes > request.maxBytes ||
      (request.sizeBytes !== undefined && delivery.sizeBytes !== request.sizeBytes) ||
      (request.mediaType !== undefined && delivery.mediaType !== request.mediaType) ||
      (request.allowedMediaTypes !== undefined &&
        request.allowedMediaTypes[delivery.mediaType] === undefined)
    ) {
      throw new Error("Resource evidence mismatch");
    }

    let fetchTarget: string | URL = delivery.url;
    if (request.requireSameOrigin) {
      const url = new URL(delivery.url, location.href);
      if (
        url.origin !== location.origin ||
        !["http:", "https:", "blob:"].includes(url.protocol) ||
        url.username ||
        url.password
      ) {
        throw new Error("Invalid resource delivery URL");
      }
      fetchTarget = url;
    }

    const response = await fetch(fetchTarget, {
      signal: request.signal,
      cache: "no-store",
      redirect: "error",
      ...(request.requireSameOrigin ? { credentials: "same-origin" as const } : {}),
    });
    if (!response.ok || !response.body) {
      throw new Error("Resource payload unavailable");
    }
    if (
      request.requireContentType &&
      response.headers.get("content-type")?.split(";")[0]?.trim() !== delivery.mediaType
    ) {
      throw new Error("Resource content type mismatch");
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        request.signal.throwIfAborted();
        const next = await reader.read();
        if (next.done) break;
        size += next.value.byteLength;
        if (size > delivery.sizeBytes || size > request.maxBytes) {
          throw new Error("Resource payload exceeds declared size");
        }
        chunks.push(next.value);
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    if (size !== delivery.sizeBytes) {
      throw new Error("Resource payload incomplete");
    }

    const bytes = new Uint8Array(new ArrayBuffer(size));
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const digest = Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
    if (digest !== request.sha256) {
      throw new Error("Resource digest mismatch");
    }
    request.signal.throwIfAborted();
    return { bytes, delivery };
  } finally {
    await request.client.releaseResourceDelivery?.(delivery).catch(() => {});
  }
}

export async function fetchVerifiedResourceText(
  request: VerifiedResourceRequest,
): Promise<{ readonly text: string; readonly sizeBytes: number }> {
  const { bytes } = await fetchVerifiedResourceBytes(request);
  return {
    text: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    sizeBytes: bytes.byteLength,
  };
}
