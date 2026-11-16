// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { ResourceMediaPlayback } from "../src/ui/resources/media.js";
import type { Client, PreparedResourceDelivery } from "../src/client/contracts.js";

it("uses actual duration and position, seeks with a native range, and reports explicit play rejection", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  const owner = { readSnapshot: vi.fn(), dispatchAction: vi.fn(), prepareResourceDelivery: vi.fn(async (input: Parameters<NonNullable<Client["prepareResourceDelivery"]>>[0]): Promise<PreparedResourceDelivery> => ({ kind: "web.resource-delivery", ...input, resourceKind: "audio", mediaType: "audio/wav", url: "/sound", sizeBytes: 10, expiresAt: Date.now() + 60_000 })), releaseResourceDelivery: vi.fn(async () => undefined) } satisfies Client;
  try {
    await act(async () => root.render(<ResourceMediaPlayback client={owner} resourceId="sound" sha256={"a".repeat(64)} kind="audio" label="Meeting"/>));
    expect(owner.prepareResourceDelivery).not.toHaveBeenCalled();
    host.querySelector<HTMLButtonElement>("button")!.focus();
    await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
    const audio = host.querySelector("audio")!;
    Object.defineProperty(audio, "duration", { value: 125 });
    await act(async () => { audio.dispatchEvent(new Event("loadedmetadata")); audio.dispatchEvent(new Event("play")); });
    expect(host.querySelector("[data-ui-audio-time]")?.textContent).toBe("0:00 / 2:05");
    expect(audio.controls).toBe(false);
    expect(document.activeElement).toBe(host.querySelector("[data-ui-audio-toggle]"));
    audio.currentTime = 42;
    await act(async () => audio.dispatchEvent(new Event("timeupdate")));
    const seek = host.querySelector<HTMLInputElement>('input[type="range"]')!;
    expect(seek.value).toBe("42");
    expect(seek.getAttribute("aria-valuetext")).toBe("0:42 / 2:05");
    await act(async () => host.querySelector<HTMLButtonElement>("[data-ui-audio-toggle]")!.click());
    expect(pause).toHaveBeenCalledTimes(1);
    await act(async () => audio.dispatchEvent(new Event("pause")));
    play.mockRejectedValueOnce(new Error("private-url?secret"));
    await act(async () => host.querySelector<HTMLButtonElement>("[data-ui-audio-toggle]")!.click());
    expect(host.textContent).toContain("Playback failed"); expect(host.textContent).not.toContain("secret");
    await act(async () => host.querySelector<HTMLButtonElement>("[data-ui-audio-toggle]")!.click());
    await act(async () => audio.dispatchEvent(new Event("play")));
    expect(host.textContent).not.toContain("Playback failed");
    expect(owner.prepareResourceDelivery).toHaveBeenCalledTimes(1);
  } finally { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); }
});
