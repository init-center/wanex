// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { ResourceImagePreview } from "../src/ui/resources/preview.js";
import type { Client, PreparedResourceDelivery } from "../src/client/contracts.js";
import { ToolActivity, type ConversationToolPart } from "../src/ui/conversation/tool-activity.js";

let root: Root, host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("shares one authorized delivery with the viewer, shows natural dimensions and returns focus", async () => {
  const delivery: PreparedResourceDelivery = { kind: "web.resource-delivery", url: "/image.png", resourceId: "image", sha256: "a".repeat(64), resourceKind: "image", mediaType: "image/png", sizeBytes: 10, purpose: "preview", sessionId: "session", expiresAt: 10000 };
  const prepare = vi.fn(async () => delivery), release = vi.fn(async () => undefined);
  const client: Client = { readSnapshot: vi.fn(), dispatchAction: vi.fn(), prepareResourceDelivery: prepare, releaseResourceDelivery: release };
  await act(async () => root.render(<ResourceImagePreview client={client} resourceId="image" sha256={delivery.sha256} sessionId="session" label="Lake" />));
  const image = host.querySelector("img")!;
  Object.defineProperties(image, { naturalWidth: { value: 1600 }, naturalHeight: { value: 900 } });
  await act(async () => image.dispatchEvent(new Event("load")));
  expect(host.textContent).toContain("1600 × 900");
  const open = host.querySelector<HTMLButtonElement>('[data-ui-image-enlarge]')!;
  open.focus();
  await act(async () => open.click());
  expect(host.querySelector("dialog")?.open).toBe(true);
  expect(prepare).toHaveBeenCalledExactlyOnceWith({ resourceId: "image", sha256: delivery.sha256, sessionId: "session", purpose: "preview" });
  await act(async () => host.querySelector<HTMLButtonElement>('dialog button[aria-label="Close image"]')!.click());
  expect(document.activeElement).toBe(open);
  expect(host.querySelector("dialog")?.open).toBe(false);
  await act(async () => root.render(null));
  expect(release).toHaveBeenCalledExactlyOnceWith(delivery);
});

it("shows a generation placeholder only for a known running image operation, never retries generation", async () => {
  for (const state of ["running", "waiting", "succeeded", "failed", "cancelled", "needs_attention"] as const) {
    const tool: ConversationToolPart = { type: "tool", key: "generation", name: "image_generate", state,
      activityMessages: { summary: { code: "generate_image" }, details: [] } };
    await act(async () => root.render(<ToolActivity tools={[tool]} />));
    expect(host.querySelectorAll('[data-ui-image-generating]')).toHaveLength(state === "running" ? 1 : 0);
    expect(host.textContent).not.toContain("1024");
    expect(host.querySelector('[data-ui-image-generating] button')).toBeNull();
  }
});
