// @vitest-environment happy-dom

import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { useVoiceInput } from "../src/ui/composer/use-voice-input.js";
import { FileDiffView } from "../src/ui/conversation/file-diff.js";
import { useFindTextHighlights } from "../src/ui/conversation/find-bar.js";
import { StatusToast } from "../src/ui/primitives/toast.js";
import { VoiceInputPurposeRow } from "../src/ui/settings/voice-input-card.js";
import type { Client } from "../src/client/contracts.js";

let root: Root | undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("Wave D UI regression suite", () => {
  it("keeps StatusToast auto-dismiss timer intact when parent re-renders with new inline onDismiss", async () => {
    vi.useFakeTimers();
    const dismissCount = vi.fn();
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);

    const renderWithNonce = async (nonce: number) => {
      await act(async () => {
        root!.render(
          <StatusToast
            message="Saved"
            autoDismissMs={1_000}
            onDismiss={() => dismissCount(nonce)}
          />,
        );
      });
    };

    await renderWithNonce(1);
    await act(async () => {
      vi.advanceTimersByTime(600);
    });
    // Parent streams/re-renders with a fresh inline callback.
    await renderWithNonce(2);
    await act(async () => {
      vi.advanceTimersByTime(450);
    });
    // Must fire at 1,000ms total without resetting the timer to 1,600ms, calling latest callback.
    expect(dismissCount).toHaveBeenCalledTimes(1);
    expect(dismissCount).toHaveBeenCalledWith(2);
  });

  it("prevents background empty-query useFindTextHighlights from wiping another active owner's CSS.highlights", async () => {
    const highlights = new Map<string, unknown>();
    class FakeHighlight {
      readonly ranges: Range[];
      constructor(...ranges: Range[]) {
        this.ranges = ranges;
      }
    }
    vi.stubGlobal("CSS", { highlights });
    vi.stubGlobal("Highlight", FakeHighlight);

    function Harness({ bgRevision }: { readonly bgRevision: string }) {
      const dialogRef = useRef<HTMLDivElement>(null);
      const bgRef = useRef<HTMLDivElement>(null);
      useFindTextHighlights(dialogRef, "needle", "row-1", "1", { rowAttribute: "uiArchivedRow" });
      useFindTextHighlights(bgRef, "", undefined, bgRevision);
      return (
        <div>
          <div ref={dialogRef}>
            <div data-ui-archived-row="row-1">found needle here</div>
          </div>
          <div ref={bgRef}>
            <div data-ui-conversation-row="bg-1">background text</div>
          </div>
        </div>
      );
    }

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(<Harness bgRevision="r1" />);
    });
    expect(highlights.has("wanex-find-active")).toBe(true);

    // Background timeline updates with empty query -> must NOT clear dialog highlights.
    await act(async () => {
      root!.render(<Harness bgRevision="r2" />);
    });
    expect(highlights.has("wanex-find-active")).toBe(true);
  });

  it("wraps FileDiffView gap button inside role=cell (preserving button semantics) and resets expanded gaps on file switch", async () => {
    const makeLines = (prefix: string) =>
      Array.from({ length: 20 }, (_, i) => `${prefix} line ${i + 1}`).join("\n");
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);

    const beforeA = makeLines("a");
    const afterA = beforeA.replace("a line 19", "a line 19 edited");
    await act(async () => {
      root!.render(
        <AppLanguageProvider locale="en">
          <FileDiffView
            path="a.ts"
            before={{ text: beforeA, truncated: false }}
            after={{ text: afterA, truncated: false }}
          />
        </AppLanguageProvider>,
      );
    });

    const gapBtn = host.querySelector<HTMLButtonElement>('[data-ui-diff-gap="0"]');
    expect(gapBtn).not.toBeNull();
    expect(gapBtn!.getAttribute("role")).toBeNull();
    expect(gapBtn!.parentElement?.getAttribute("role")).toBe("cell");

    await act(async () => {
      gapBtn!.click();
    });
    expect(host.querySelector('[data-ui-diff-gap="0"]')).toBeNull();

    // Switching to another file resets expanded gap indices.
    const beforeB = makeLines("b");
    const afterB = beforeB.replace("b line 19", "b line 19 edited");
    await act(async () => {
      root!.render(
        <AppLanguageProvider locale="en">
          <FileDiffView
            path="b.ts"
            before={{ text: beforeB, truncated: false }}
            after={{ text: afterB, truncated: false }}
          />
        </AppLanguageProvider>,
      );
    });
    expect(host.querySelector('[data-ui-diff-gap="0"]')).not.toBeNull();
  });

  it("blocks concurrent double-click start() in useVoiceInput via synchronous busyRef", async () => {
    let resolveMic: ((stream: MediaStream) => void) | undefined;
    const getUserMedia = vi.fn(
      () =>
        new Promise<MediaStream>((resolve) => {
          resolveMic = resolve;
        }),
    );
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    });
    class StubRecorder {
      static isTypeSupported = () => true;
      state = "inactive";
      mimeType = "audio/webm";
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
      }
    }
    vi.stubGlobal("MediaRecorder", StubRecorder);

    let startFn: (() => Promise<void>) | undefined;
    function Harness() {
      const voice = useVoiceInput({
        client: { transcribeAudio: vi.fn() },
        onTranscript: vi.fn(),
      });
      startFn = voice.start;
      return null;
    }

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<Harness />);
    });

    await act(async () => {
      void startFn!();
      void startFn!();
    });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    const stopTrack = vi.fn();
    await act(async () => {
      resolveMic!({ getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream);
    });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it("keeps VoiceInputPurposeRow dialog open and does not refetch when locale changes", async () => {
    const readAudioTranscriptionConfig = vi.fn(async () => ({
      kind: "web.audio-transcription-config" as const,
      config: { mode: "auto" as const, credentialConfigured: false },
      readiness: { ready: false, source: "none" as const },
    }));
    const client = {
      readAudioTranscriptionConfig,
      saveAudioTranscriptionConfig: vi.fn(),
    } as unknown as Client;

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <AppLanguageProvider locale="en">
          <VoiceInputPurposeRow client={client} />
        </AppLanguageProvider>,
      );
    });
    expect(readAudioTranscriptionConfig).toHaveBeenCalledTimes(1);

    const openBtn = host.querySelector<HTMLButtonElement>("[data-ui-voice-settings-open]") ??
      host.querySelector<HTMLButtonElement>("button");
    expect(openBtn).not.toBeNull();
    await act(async () => {
      openBtn!.click();
    });
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();

    // Switch language: must NOT re-fetch config or close the open dialog.
    await act(async () => {
      root!.render(
        <AppLanguageProvider locale="zh-CN">
          <VoiceInputPurposeRow client={client} />
        </AppLanguageProvider>,
      );
    });
    expect(readAudioTranscriptionConfig).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });
});
