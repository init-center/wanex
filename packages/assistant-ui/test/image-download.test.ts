// @vitest-environment happy-dom
import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vite-plus/test";
import type { Client, PreparedResourceDelivery } from "../src/client/contracts.js";
import { readImageDownload } from "../src/ui/resources/image-download.js";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it("downloads the exact bounded original bytes under a fresh authorized scope and releases delivery", async () => {
  const content = new Uint8Array([1, 2, 3]);
  const sha256 = createHash("sha256").update(content).digest("hex");
  const delivery: PreparedResourceDelivery = { kind: "web.resource-delivery", url: "/resource?token=test", resourceId: "image", sha256, resourceKind: "image", mediaType: "image/png", sizeBytes: 3, purpose: "preview", sessionId: "session", expiresAt: 10000 };
  const prepare = vi.fn(async () => delivery), release = vi.fn(async () => undefined);
  const client: Client = { readSnapshot: vi.fn(), dispatchAction: vi.fn(), prepareResourceDelivery: prepare, releaseResourceDelivery: release };
  const fetch = vi.fn(async () => new Response(content, { headers: { "Content-Type": "image/png" } }));
  vi.stubGlobal("fetch", fetch);
  const result = await readImageDownload(client, { resourceId: "image", sha256, sessionId: "session" }, new AbortController().signal);
  expect(new Uint8Array(await result.blob.arrayBuffer())).toEqual(content);
  expect(result.filename).toBe(`image-${sha256.slice(0, 12)}.png`);
  expect(prepare).toHaveBeenCalledExactlyOnceWith({ resourceId: "image", sha256, sessionId: "session", purpose: "preview" });
  expect(release).toHaveBeenCalledExactlyOnceWith(delivery);
  prepare.mockResolvedValue({ ...delivery, url: "https://external.invalid/secret" });
  await expect(readImageDownload(client, { resourceId: "image", sha256, sessionId: "session" }, new AbortController().signal)).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(release).toHaveBeenCalledTimes(2);
});
