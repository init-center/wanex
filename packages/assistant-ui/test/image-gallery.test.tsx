// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { Client, PreparedResourceDelivery } from "../src/client/contracts.js";
import { ResourceImageGallery } from "../src/ui/resources/image-gallery.js";

let root: Root, host: HTMLDivElement;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const images = Array.from({ length: 6 }, (_, index) => ({ resourceId: `image-${index}`, sha256: String(index).repeat(64), label: `Image ${index + 1}` }));
function client() {
  const prepareResourceDelivery = vi.fn(async (input: Parameters<NonNullable<Client["prepareResourceDelivery"]>>[0]): Promise<PreparedResourceDelivery> => ({ kind: "web.resource-delivery", ...input, resourceKind: "image", mediaType: "image/png", sizeBytes: 10, url: `/bytes/${input.resourceId}`, expiresAt: Date.now() + 60_000 }));
  const releaseResourceDelivery = vi.fn(async (_delivery: PreparedResourceDelivery) => undefined);
  return { readSnapshot: vi.fn(), dispatchAction: vi.fn(), prepareResourceDelivery, releaseResourceDelivery } satisfies Client;
}
async function loaded() { await act(async () => host.querySelectorAll<HTMLImageElement>('[data-ui-preview-image]').forEach(image => image.dispatchEvent(new Event("load")))); }
async function arrow(key: string) { await act(async () => host.querySelector("dialog")!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }))); }

it("loads four thumbnails, shares their deliveries, and reads overflow images only when selected", async () => {
  const owner = client();
  await act(async () => root.render(<ResourceImageGallery client={owner} images={images} sessionId="session"/>));
  expect(owner.prepareResourceDelivery).toHaveBeenCalledTimes(4);
  await loaded();
  expect(host.querySelector('[data-ui-image-count="6"]')?.textContent).toContain("+2");
  const trigger = host.querySelectorAll<HTMLButtonElement>("[data-ui-image-enlarge]")[3]!;
  trigger.focus(); await act(async () => trigger.click());
  const dialog = host.querySelector("dialog")!;
  expect(dialog.open).toBe(true);
  expect(dialog.querySelector('[data-ui-viewer-image]')?.getAttribute("data-ui-viewer-image")).toBe("image-3");
  expect(owner.prepareResourceDelivery).toHaveBeenCalledTimes(4);
  await arrow("ArrowRight");
  expect(host.querySelector("dialog")).toBe(dialog);
  expect(owner.prepareResourceDelivery).toHaveBeenCalledTimes(5);
  await arrow("ArrowRight");
  expect(owner.prepareResourceDelivery).toHaveBeenCalledTimes(6);
  expect(dialog.querySelector('[data-go="1"]')?.hasAttribute("disabled")).toBe(true);
  await arrow("ArrowRight"); expect(owner.prepareResourceDelivery).toHaveBeenCalledTimes(6);
  await arrow("ArrowLeft");
  await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Close image"]')!.click());
  expect(document.activeElement).toBe(trigger);
  expect(dialog.open).toBe(false);
  await act(async () => root.render(null));
  const prepared = await Promise.all(owner.prepareResourceDelivery.mock.results.map(call => call.value));
  expect(owner.releaseResourceDelivery.mock.calls.map(call => call[0])).toEqual(expect.arrayContaining(prepared));
  expect(owner.releaseResourceDelivery).toHaveBeenCalledTimes(prepared.length);
});

it("closes an old viewer on a session change without moving focus into the old scope", async () => {
  const owner = client();
  await act(async () => root.render(<ResourceImageGallery client={owner} images={images.slice(0, 2)} sessionId="old"/>)); await loaded();
  await act(async () => host.querySelector<HTMLButtonElement>("[data-ui-image-enlarge]")!.click());
  const other = document.createElement("input"); document.body.append(other); other.focus();
  await act(async () => root.render(<ResourceImageGallery client={owner} images={images.slice(0, 2)} sessionId="new"/>));
  expect(host.querySelector("dialog")!.open).toBe(false);
  expect(document.activeElement).toBe(other);
  expect(owner.releaseResourceDelivery).toHaveBeenCalledTimes(2);
  expect(owner.prepareResourceDelivery).toHaveBeenCalledTimes(4);
  expect(owner.prepareResourceDelivery.mock.calls.slice(-2).every(([input]) => input.sessionId === "new")).toBe(true);
  other.remove();
});

it("reveals only a newly delivered image after observed generation, never historical or remounted images", async () => {
  const { GeneratedImageReveal } = await import("../src/ui/resources/image-reveal.js");
  type Row = import("../src/application/model.js").ConversationHistoryRow;
  const owner = client();
  const row = (items: typeof images): Row => ({ id: "result", role: "assistant", kind: "message", status: "completed", createdAt: 1, updatedAt: 1, capabilityRequests: [], parts: items.map(image => ({ type: "resource", key: image.resourceId, ...image, kind: "image", origin: "model_output", sizeBytes: 10 })) });
  async function render(items: typeof images, running: boolean) {
    await act(async () => root.render(<GeneratedImageReveal client={owner} sessionId="session" operationId="operation" rows={[row(items)]} runningGeneration={running}><ResourceImageGallery client={owner} images={items} sessionId="session"/></GeneratedImageReveal>));
    await loaded();
  }
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  await render(images.slice(0, 1), true);
  expect(host.querySelector('[data-ui-image-reveal="true"]')).toBeNull();
  await render(images.slice(0, 2), false);
  expect(host.querySelectorAll('[data-ui-image-reveal="true"]')).toHaveLength(1);
  const revealed = host.querySelector('[data-ui-image-reveal="true"]')!;
  expect(revealed.closest('[data-ui-resource-preview]')?.getAttribute("data-ui-resource-preview")).toBe("image-1");
  await act(async () => revealed.dispatchEvent(new Event("animationend", { bubbles: true })));
  await loaded();
  expect(host.querySelector('[data-ui-image-reveal="true"]')).toBeNull();
  await act(async () => root.render(null));
  await render(images.slice(0, 2), false);
  expect(host.querySelector('[data-ui-image-reveal="true"]')).toBeNull();
});

it("caches natural image dimensions and reserves single-image aspect ratio across remounts", async () => {
  const owner = client();
  const single = images.slice(0, 1);
  await act(async () => root.render(<ResourceImageGallery client={owner} images={single} sessionId="session-dim"/>));
  const img = host.querySelector<HTMLImageElement>("[data-ui-preview-image]")!;
  Object.defineProperty(img, "naturalWidth", { value: 1200, configurable: true });
  Object.defineProperty(img, "naturalHeight", { value: 800, configurable: true });
  await loaded();

  // Unmount and remount while delivery is still pending -> cached aspect-ratio is reserved on frame 1!
  await act(async () => root.render(null));
  let resolveSecond!: (value: PreparedResourceDelivery) => void;
  owner.prepareResourceDelivery.mockImplementationOnce(
    () => new Promise<PreparedResourceDelivery>((resolve) => { resolveSecond = resolve; }),
  );
  await act(async () => root.render(<ResourceImageGallery client={owner} images={single} sessionId="session-dim"/>));
  const tile = host.querySelector<HTMLElement>('[data-ui-resource-preview="image-0"] > div')!;
  expect(tile.style.aspectRatio).toBe("1200 / 800");
  resolveSecond({
    kind: "web.resource-delivery",
    resourceId: "image-0",
    sha256: "0".repeat(64),
    sessionId: "session-dim",
    purpose: "preview",
    resourceKind: "image",
    mediaType: "image/png",
    sizeBytes: 10,
    url: "/bytes/image-0-second",
    expiresAt: Date.now() + 60_000,
  });
  await act(async () => Promise.resolve());
});
