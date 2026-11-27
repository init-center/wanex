import type { Client } from "../../client/contracts.js";
import { fetchVerifiedResourceBytes } from "./fetch-verified.js";

const extensions: Readonly<Record<string, string>> = {
  "image/avif": "avif",
  "image/gif": "gif",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};
const maximumBytes = 25 * 1024 * 1024;

export async function readImageDownload(
  client: Client,
  request: {
    readonly resourceId: string;
    readonly sha256: string;
    readonly sessionId?: string;
  },
  signal: AbortSignal,
): Promise<{ readonly blob: Blob; readonly filename: string }> {
  const { bytes, delivery } = await fetchVerifiedResourceBytes({
    client,
    resourceId: request.resourceId,
    sha256: request.sha256,
    sessionId: request.sessionId,
    maxBytes: maximumBytes,
    resourceKind: "image",
    allowedMediaTypes: extensions,
    requireSameOrigin: true,
    requireContentType: true,
    signal,
  });
  const extension = extensions[delivery.mediaType]!;
  return {
    blob: new Blob([bytes], { type: delivery.mediaType }),
    filename: `image-${request.sha256.slice(0, 12)}.${extension}`,
  };
}
