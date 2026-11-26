// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { AudioSpeechConfigSnapshot, Client } from "../src/client/contracts.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { MessageActions } from "../src/ui/conversation/message-actions.js";
import {
  chunkSpeechText,
  detectSpeechLanguage,
  markdownToSpeechText,
} from "../src/ui/conversation/speech.js";
import { SpeechPlaybackProvider } from "../src/ui/conversation/speech-playback.js";
import { VoiceOutputPurposeRow } from "../src/ui/settings/voice-output-card.js";

let root: Root | undefined;

class FakeUtterance {
  lang = "";
  rate = 1;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly text: string) {}
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("Phase 2084: markdown-to-speech sanitizer and chunker", () => {
  it("strips code fences, URLs, LaTeX, HTML, and table dividers while keeping readable prose", () => {
    const input = [
      "## Summary",
      "Check [Wanex docs](https://example.com/docs) and `runCheck()`.",
      "```ts",
      "const secret = 123;",
      "```",
      "| Col | Val |",
      "| --- | --- |",
      "| A | 1 |",
      "Visit https://raw.example/link for **more** details.",
    ].join("\n");
    const clean = markdownToSpeechText(input);
    expect(clean).toContain("Summary");
    expect(clean).toContain("Wanex docs");
    expect(clean).toContain("runCheck()");
    expect(clean).toContain("more details.");
    expect(clean).not.toContain("const secret");
    expect(clean).not.toContain("https://");
    expect(clean).not.toContain("```");
    expect(clean).not.toContain("---");
  });

  it("chunks long prose along sentence boundaries and detects CJK language", () => {
    const longText = "这是第一句话。这是第二句话。".repeat(30);
    const chunks = chunkSpeechText(longText, 140);
    expect(chunks.length).toBeGreaterThan(2);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(140);
    }
    expect(detectSpeechLanguage("深圳今天天气不错", "en-US")).toBe("zh-CN");
    expect(detectSpeechLanguage("Hello world", "en-US")).toBe("en-US");
  });
});

describe("Phase 2084: MessageActions speech playback & single active speaker", () => {
  it("speaks via browser speechSynthesis, supports pause/resume/speed/stop, and enforces one active speaker", async () => {
    const spoken: FakeUtterance[] = [];
    const synthesis = {
      speak: vi.fn((u: FakeUtterance) => {
        spoken.push(u);
      }),
      pause: vi.fn(),
      resume: vi.fn(),
      cancel: vi.fn(),
    };
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: synthesis,
    });

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const client = {
      readSnapshot: vi.fn(),
      dispatchAction: vi.fn(),
    } as unknown as Client;

    await act(async () => {
      root!.render(
        <AppLanguageProvider locale="en">
          <SpeechPlaybackProvider client={client} language="en">
            <MessageActions rowId="msg-1" text="First **reply** text." dispatch={vi.fn()} />
            <MessageActions rowId="msg-2" text="第二条回复内容。" dispatch={vi.fn()} />
          </SpeechPlaybackProvider>
        </AppLanguageProvider>,
      );
    });

    const firstRow = document.querySelector('[data-ui-message-actions="msg-1"]')!;
    const secondRow = document.querySelector('[data-ui-message-actions="msg-2"]')!;

    await act(async () => {
      firstRow.querySelector<HTMLButtonElement>('[data-ui-action="speak-reply"]')!.click();
    });
    expect(spoken).toHaveLength(1);
    expect(spoken[0]!.text).toBe("First reply text.");
    expect(spoken[0]!.lang).toBe("en");
    expect(firstRow.querySelector('[data-ui-action="toggle-speech-pause"]')).not.toBeNull();

    await act(async () => {
      firstRow.querySelector<HTMLButtonElement>('[data-ui-action="toggle-speech-pause"]')!.click();
    });
    expect(synthesis.pause).toHaveBeenCalledTimes(1);

    await act(async () => {
      firstRow.querySelector<HTMLButtonElement>('[data-ui-action="toggle-speech-pause"]')!.click();
    });
    expect(synthesis.resume).toHaveBeenCalledTimes(1);

    const speedBtn = firstRow.querySelector<HTMLButtonElement>('[data-ui-action="cycle-speech-speed"]')!;
    expect(speedBtn.textContent).toBe("1×");
    await act(async () => {
      speedBtn.click();
    });
    expect(speedBtn.textContent).toBe("1.25×");

    // Starting msg-2 stops msg-1 cleanly and switches active speaker.
    await act(async () => {
      secondRow.querySelector<HTMLButtonElement>('[data-ui-action="speak-reply"]')!.click();
    });
    expect(synthesis.cancel).toHaveBeenCalled();
    expect(spoken).toHaveLength(2);
    expect(spoken[1]!.lang).toBe("zh-CN");
    expect(spoken[1]!.rate).toBe(1.25);
    expect(firstRow.querySelector('[data-ui-action="stop-speech"]')).toBeNull();
    expect(secondRow.querySelector('[data-ui-action="stop-speech"]')).not.toBeNull();

    await act(async () => {
      secondRow.querySelector<HTMLButtonElement>('[data-ui-action="stop-speech"]')!.click();
    });
    expect(secondRow.querySelector('[data-ui-action="speak-reply"]')).not.toBeNull();
  });

  it("synthesizes via Host TTS when configured and revokes Blob URL on completion", async () => {
    const createdUrls: string[] = [];
    const revokedUrls: string[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
      const url = `blob:tts-${createdUrls.length + 1}`;
      createdUrls.push(url);
      return url;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
      revokedUrls.push(url);
    });

    const audioInstances: FakeAudio[] = [];
    class FakeAudio {
      playbackRate = 1;
      paused = false;
      ended = false;
      onplay: (() => void) | null = null;
      onpause: (() => void) | null = null;
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(public src: string) {
        audioInstances.push(this);
      }
      play = vi.fn(async () => {
        this.paused = false;
        this.onplay?.();
      });
      pause = vi.fn(() => {
        this.paused = true;
        this.onpause?.();
      });
    }
    vi.stubGlobal("Audio", FakeAudio);

    const hostConfig: AudioSpeechConfigSnapshot = {
      kind: "web.audio-speech-config",
      config: {
        mode: "custom",
        baseUrl: "https://api.siliconflow.cn/v1",
        modelId: "FunAudioLLM/CosyVoice2-0.5B",
        voice: "FunAudioLLM/CosyVoice2-0.5B:alex",
        speed: 1.25,
        autoSpeakAfterVoiceInput: true,
        credentialConfigured: true,
      },
      readiness: {
        ready: true,
        engine: "host",
        source: "custom",
        providerLabel: "api.siliconflow.cn",
        modelId: "FunAudioLLM/CosyVoice2-0.5B",
        voice: "FunAudioLLM/CosyVoice2-0.5B:alex",
      },
    };
    const synthesizeSpeech = vi.fn(async () => ({
      kind: "web.audio-synthesized" as const,
      content: new Uint8Array([1, 2, 3]),
      mediaType: "audio/mpeg",
      modelId: "FunAudioLLM/CosyVoice2-0.5B",
      providerId: "openai-compatible",
    }));
    const client = {
      readSnapshot: vi.fn(),
      dispatchAction: vi.fn(),
      readAudioSpeechConfig: vi.fn(async () => hostConfig),
      synthesizeSpeech,
    } as unknown as Client;

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <AppLanguageProvider locale="en">
          <SpeechPlaybackProvider client={client} language="en">
            <MessageActions rowId="msg-host" text="Hello neural voice" dispatch={vi.fn()} />
          </SpeechPlaybackProvider>
        </AppLanguageProvider>,
      );
    });

    const row = document.querySelector('[data-ui-message-actions="msg-host"]')!;
    await act(async () => {
      row.querySelector<HTMLButtonElement>('[data-ui-action="speak-reply"]')!.click();
    });
    expect(synthesizeSpeech).toHaveBeenCalledTimes(1);
    expect(audioInstances).toHaveLength(1);
    expect(audioInstances[0]!.playbackRate).toBe(1.25);

    await act(async () => {
      audioInstances[0]!.ended = true;
      audioInstances[0]!.onended?.();
    });
    expect(revokedUrls).toEqual(["blob:tts-1"]);
    expect(row.querySelector('[data-ui-action="speak-reply"]')).not.toBeNull();
  });
});

describe("Phase 2084: VoiceOutputPurposeRow settings dialog", () => {
  it("opens the Lunar settings dialog, switches to SiliconFlow preset, toggles auto-speak, and saves", async () => {
    const readAudioSpeechConfig = vi.fn(async (): Promise<AudioSpeechConfigSnapshot> => ({
      kind: "web.audio-speech-config",
      config: { mode: "browser", speed: 1, autoSpeakAfterVoiceInput: false, credentialConfigured: false },
      readiness: { ready: true, engine: "browser", source: "browser" },
    }));
    const saveAudioSpeechConfig = vi.fn(async (req): Promise<AudioSpeechConfigSnapshot> => ({
      kind: "web.audio-speech-config",
      config: {
        mode: req.mode,
        ...(req.baseUrl ? { baseUrl: req.baseUrl } : {}),
        ...(req.modelId ? { modelId: req.modelId } : {}),
        ...(req.voice ? { voice: req.voice } : {}),
        speed: req.speed ?? 1,
        autoSpeakAfterVoiceInput: req.autoSpeakAfterVoiceInput === true,
        credentialConfigured: Boolean(req.credential),
      },
      readiness: {
        ready: true,
        engine: "host",
        source: "custom",
        providerLabel: "api.siliconflow.cn",
        modelId: req.modelId ?? "FunAudioLLM/CosyVoice2-0.5B",
      },
    }));

    const client = {
      readSnapshot: vi.fn(),
      dispatchAction: vi.fn(),
      readAudioSpeechConfig,
      saveAudioSpeechConfig,
    } as unknown as Client;

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <AppLanguageProvider locale="en">
          <SpeechPlaybackProvider client={client} language="en">
            <VoiceOutputPurposeRow client={client} />
          </SpeechPlaybackProvider>
        </AppLanguageProvider>,
      );
    });

    const trigger = document.querySelector<HTMLButtonElement>("[data-ui-voice-output-trigger]")!;
    expect(trigger.dataset.uiVoiceOutputReadiness).toBe("ready");
    expect(trigger.textContent).toContain("System");

    await act(async () => {
      trigger.click();
    });
    expect(document.querySelector("[data-ui-editor-dialog]")).not.toBeNull();
    expect(document.querySelector("[data-ui-voice-output-browser]")).not.toBeNull();

    // Switch mode to custom via Segmented button.
    const customBtn = document.querySelector<HTMLButtonElement>(
      'button[data-ui-preference="voice-output-mode"][data-ui-preference-value="custom"]',
    )!;
    await act(async () => {
      customBtn.click();
    });

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-voice-output-preset="siliconflow"]')!.click();
    });
    expect(document.querySelector<HTMLInputElement>('input[name="voice-output-voice"]')?.value).toBe(
      "FunAudioLLM/CosyVoice2-0.5B:alex",
    );

    const autoSpeakInput = document.querySelector<HTMLInputElement>('input[name="voice-output-auto-speak"]')!;
    await act(async () => {
      autoSpeakInput.click();
    });

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-action="save-voice-output-settings"]')!.click();
    });

    expect(saveAudioSpeechConfig).toHaveBeenCalledWith({
      mode: "custom",
      baseUrl: "https://api.siliconflow.cn/v1",
      modelId: "FunAudioLLM/CosyVoice2-0.5B",
      voice: "FunAudioLLM/CosyVoice2-0.5B:alex",
      speed: 1,
      autoSpeakAfterVoiceInput: true,
    });
    expect(document.querySelector("[data-ui-editor-dialog]")).toBeNull();
    expect(document.querySelector<HTMLButtonElement>("[data-ui-voice-output-trigger]")!.textContent).toContain(
      "CosyVoice2-0.5B",
    );
  });
});
