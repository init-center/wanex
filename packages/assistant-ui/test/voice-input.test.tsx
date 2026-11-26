// @vitest-environment happy-dom

import { createHash } from "node:crypto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { Client } from "../src/client/contracts.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { useVoiceInput } from "../src/ui/composer/use-voice-input.js";
import { ComposerVoiceControl, ComposerVoiceNotice } from "../src/ui/composer/voice-button.js";
import { VoiceInputPurposeRow } from "../src/ui/settings/voice-input-card.js";

let root: Root | undefined;

class FakeMediaRecorder {
  static isTypeSupported = vi.fn(() => true);
  static instances: FakeMediaRecorder[] = [];
  state: "inactive" | "recording" = "inactive";
  mimeType: string;
  ondataavailable: ((event: BlobEvent) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(_stream: MediaStream, options?: MediaRecorderOptions) {
    this.mimeType = options?.mimeType ?? "audio/webm";
    FakeMediaRecorder.instances.push(this);
  }

  start(): void {
    this.state = "recording";
  }

  stop(): void {
    if (this.state === "inactive") return;
    this.state = "inactive";
    this.ondataavailable?.({
      data: new Blob([new Uint8Array([1, 2, 3, 4])], { type: this.mimeType }),
    } as BlobEvent);
    this.onstop?.();
  }
}

function Harness({
  client,
  onTranscript,
  onConfigure,
}: {
  readonly client: Pick<Client, "transcribeAudio" | "readAudioTranscriptionConfig">;
  readonly onTranscript: (text: string) => void;
  readonly onConfigure?: () => void;
}) {
  const voice = useVoiceInput({ client, language: "en", onTranscript });
  return (
    <AppLanguageProvider locale="en">
      <ComposerVoiceNotice voice={voice} {...(onConfigure ? { onConfigure } : {})} />
      <ComposerVoiceControl voice={voice} disabled={false} />
    </AppLanguageProvider>
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  FakeMediaRecorder.instances = [];
  vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("Phase 2069-R: composer voice input & pre-flight readiness", () => {
  it("omits the microphone button when client.transcribeAudio is unavailable", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<Harness client={{}} onTranscript={vi.fn()} />);
    });
    expect(document.querySelector('[data-ui-action="voice-start"]')).toBeNull();
  });

  it("blocks BEFORE acquiring the microphone when pre-flight readiness is false and offers 1-click Configure", async () => {
    const getUserMedia = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    });
    const onConfigure = vi.fn();
    const readAudioTranscriptionConfig = vi.fn(async () => ({
      kind: "web.audio-transcription-config" as const,
      config: { mode: "auto" as const, credentialConfigured: false },
      readiness: {
        ready: false,
        source: "none" as const,
        reason: "no_transcription_provider" as const,
      },
    }));

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <Harness
          client={{ transcribeAudio: vi.fn(), readAudioTranscriptionConfig }}
          onTranscript={vi.fn()}
          onConfigure={onConfigure}
        />,
      );
    });

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-action="voice-start"]')!.click();
    });

    expect(readAudioTranscriptionConfig).toHaveBeenCalledTimes(1);
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(document.querySelector('[data-ui-voice-error="no_provider"]')).not.toBeNull();
    const configBtn = document.querySelector<HTMLButtonElement>('[data-ui-action="voice-configure"]');
    expect(configBtn).not.toBeNull();
    await act(async () => {
      configBtn!.click();
    });
    expect(onConfigure).toHaveBeenCalledTimes(1);
  });

  it("records audio, releases MediaStream tracks on finish, and delivers transcribed text", async () => {
    const stopTrack = vi.fn();
    const getUserMedia = vi.fn(async () => ({
      getTracks: () => [{ stop: stopTrack }],
    }));
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    });

    const transcribeAudio = vi.fn(async () => ({
      kind: "web.audio-transcribed" as const,
      text: "Check Shenzhen weather",
      modelId: "FunAudioLLM/SenseVoiceSmall",
      providerId: "openai-compatible",
    }));
    const onTranscript = vi.fn();

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<Harness client={{ transcribeAudio }} onTranscript={onTranscript} />);
    });

    const micBtn = document.querySelector<HTMLButtonElement>('[data-ui-action="voice-start"]')!;
    await act(async () => {
      micBtn.click();
    });

    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(document.querySelector("[data-ui-voice-recording]")).not.toBeNull();

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-action="voice-finish"]')!.click();
    });

    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(transcribeAudio).toHaveBeenCalledTimes(1);
    expect(onTranscript).toHaveBeenCalledExactlyOnceWith("Check Shenzhen weather");
  });

  it("cancels recording cleanly without calling transcribeAudio and releases all tracks", async () => {
    const stopTrack = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: stopTrack }] })) },
    });

    const transcribeAudio = vi.fn();
    const onTranscript = vi.fn();

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<Harness client={{ transcribeAudio }} onTranscript={onTranscript} />);
    });

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-action="voice-start"]')!.click();
    });
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-action="voice-cancel"]')!.click();
    });

    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(transcribeAudio).not.toHaveBeenCalled();
    expect(onTranscript).not.toHaveBeenCalled();
  });

  it("opens the Lunar editor dialog from the purpose row, applies SiliconFlow preset, and saves", async () => {
    const readAudioTranscriptionConfig = vi.fn(async () => ({
      kind: "web.audio-transcription-config" as const,
      config: { mode: "auto" as const, credentialConfigured: false },
      readiness: {
        ready: false,
        source: "none" as const,
        reason: "no_transcription_provider" as const,
      },
    }));
    const saveAudioTranscriptionConfig = vi.fn(async (req) => ({
      kind: "web.audio-transcription-config" as const,
      config: {
        mode: req.mode,
        protocol: req.protocol,
        baseUrl: req.baseUrl,
        modelId: req.modelId,
        credentialConfigured: true,
      },
      readiness: {
        ready: true,
        source: "custom" as const,
        protocol: req.protocol,
        providerLabel: "api.siliconflow.cn",
        modelId: req.modelId,
      },
    }));

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <AppLanguageProvider locale="en">
          <VoiceInputPurposeRow
            client={
              {
                readAudioTranscriptionConfig,
                saveAudioTranscriptionConfig,
              } as unknown as Client
            }
          />
        </AppLanguageProvider>,
      );
    });

    const trigger = document.querySelector<HTMLButtonElement>("[data-ui-voice-trigger]")!;
    expect(trigger.dataset.uiVoiceReadiness).toBe("unready");
    expect(document.querySelector("[data-ui-editor-dialog]")).toBeNull();

    await act(async () => {
      trigger.click();
    });
    expect(document.querySelector("[data-ui-editor-dialog]")).not.toBeNull();
    expect(document.querySelector('[data-ui-voice-auto-status="unready"]')).not.toBeNull();

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-action="voice-switch-custom"]')!.click();
    });
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-voice-preset="siliconflow"]')!.click();
    });
    const urlInput = document.querySelector<HTMLInputElement>('input[name="voice-base-url"]')!;
    const modelInput = document.querySelector<HTMLInputElement>('input[name="voice-model-id"]')!;
    expect(urlInput.value).toBe("https://api.siliconflow.cn/v1");
    expect(modelInput.value).toBe("FunAudioLLM/SenseVoiceSmall");

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-action="save-voice-settings"]')!.click();
    });

    expect(saveAudioTranscriptionConfig).toHaveBeenCalledWith({
      mode: "custom",
      protocol: "openai-compatible",
      baseUrl: "https://api.siliconflow.cn/v1",
      modelId: "FunAudioLLM/SenseVoiceSmall",
    });
    expect(document.querySelector("[data-ui-editor-dialog]")).toBeNull();
    const updatedTrigger = document.querySelector<HTMLButtonElement>("[data-ui-voice-trigger]")!;
    expect(updatedTrigger.dataset.uiVoiceReadiness).toBe("ready");
    expect(updatedTrigger.textContent).toContain("SenseVoiceSmall");
  });

  it("auto-opens directly to the custom service picker when deep-linked from composer Configure while unready", async () => {
    const readAudioTranscriptionConfig = vi.fn(async () => ({
      kind: "web.audio-transcription-config" as const,
      config: { mode: "auto" as const, credentialConfigured: false },
      readiness: {
        ready: false,
        source: "none" as const,
        reason: "no_transcription_provider" as const,
      },
    }));
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <AppLanguageProvider locale="en">
          <VoiceInputPurposeRow
            openRequestId={1}
            client={
              {
                readAudioTranscriptionConfig,
                saveAudioTranscriptionConfig: vi.fn(),
              } as unknown as Client
            }
          />
        </AppLanguageProvider>,
      );
    });

    expect(document.querySelector("[data-ui-editor-dialog]")).not.toBeNull();
    expect(
      document
        .querySelector<HTMLButtonElement>('[data-ui-voice-preset="siliconflow"]')
        ?.getAttribute("aria-checked"),
    ).toBe("true");
    expect(document.querySelector('input[name="voice-api-key"]')).not.toBeNull();

    // Verify authentic pinned monochrome brand SVGs (SiliconCloud, Groq, OpenAI, Gemini) and late-2026 default models.
    const expectedBrandMarks = [
      ["siliconflow", "siliconcloud", "SiliconCloud", "50025587d401e07f7d82a2977146176bd8c9d9f52c54c452f31bb49c16d0cf3c", true],
      ["groq", "groq", "Groq", "078d5cf6e7a54905040c15ddacf5ea33c13042fe7739e820cedc2096e4406651", false],
      ["openai", "openai", "OpenAI", "a595df6b423920c67a7f8f73c063e4bfb72d415948097b6cac063a2366bb5186", false],
      ["gemini", "google", "Gemini", "87d5b3c4be75a66f54c1936482a263df68185545b741129badd1b7c2449c18d3", false],
    ] as const;
    for (const [presetId, mark, title, sha256, hasClipRule] of expectedBrandMarks) {
      const card = document.querySelector<HTMLButtonElement>(`[data-ui-voice-preset="${presetId}"]`)!;
      const svg = card.querySelector<SVGSVGElement>(`svg[data-ui-provider-mark="${mark}"]`)!;
      expect(svg).not.toBeNull();
      const d = svg.querySelector("path")!.getAttribute("d")!;
      const pathAttr = hasClipRule ? `clip-rule="evenodd" d="${d}"` : `d="${d}"`;
      const reconstructed = `<svg fill="currentColor" fill-rule="evenodd" height="1em" style="flex:none;line-height:1" viewBox="0 0 24 24" width="1em" xmlns="http://www.w3.org/2000/svg"><title>${title}</title><path ${pathAttr}></path></svg>`;
      expect(createHash("sha256").update(reconstructed).digest("hex")).toBe(sha256);
    }

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-voice-preset="openai"]')!.click();
    });
    expect(document.querySelector<HTMLInputElement>('input[name="voice-model-id"]')!.value).toBe(
      "gpt-transcribe",
    );

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-voice-preset="gemini"]')!.click();
    });
    expect(document.querySelector<HTMLInputElement>('input[name="voice-model-id"]')!.value).toBe(
      "gemini-3.5-transcribe",
    );
    // Fixed-protocol presets must not expose a protocol switcher that could break the endpoint.
    expect(document.querySelector('[data-ui-preference="voice-protocol"]')).toBeNull();

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-voice-preset="local"]')!.click();
    });
    expect(document.querySelector('[data-ui-preference="voice-protocol"]')).toBeNull();

    // Only the Custom endpoint card exposes the protocol selector.
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-voice-preset="custom"]')!.click();
    });
    expect(document.querySelector('[data-ui-preference="voice-protocol"]')).not.toBeNull();
  });
});
